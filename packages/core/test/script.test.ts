import { describe, expect, it } from "vitest";
import { assemblePlan, buildUserPrompt, buildSystemPrompt, type PlannerOutput } from "../src/claude/planner.js";
import { fallbackPlan } from "../src/fallback.js";
import { planWithFallback } from "../src/plan.js";
import type { ClipAnalysis, PlannerInput, Transcript } from "../src/providers.js";
import { EditPlan } from "../src/schema.js";
import { alignScript, buildScriptCaptions, fitScriptToDuration, scriptIssues, scriptTimeline, splitScript } from "../src/script.js";
import { tightenPlan } from "../src/tighten.js";

/** 문장마다 [시작, 글]. 단어당 0.3초, 문장 사이는 1초 이상 쉰다. */
function transcript(clipId: string, sentences: [number, string][]): Transcript {
  const words = sentences.flatMap(([start, text]) =>
    text.split(" ").map((w, i) => ({ text: w, start: start + i * 0.3, end: start + i * 0.3 + 0.28 })),
  );
  return { clipId, language: "ko", text: words.map((w) => w.text).join(" "), words };
}

const SCRIPT = ["안녕하세요 오늘은 보조배터리를 소개할게요.", "크기가 정말 작고 가벼워요.", "충전 속도도 아주 빠릅니다."];

// 영상에서는 문장을 다른 순서로 말했고, 첫 문장은 두 번(NG) 말했고, 대본에 없는 말도 했다.
const t1 = transcript("clip1", [
  [0, "충전 속도도 아주 빠릅니다"], // 3번째 줄
  [4, "음 그러니까 잠깐만요 다시"], // 애드리브
  [8, "안녕하세요 오늘은 보조배터"], // 1번째 줄 NG
  [12, "안녕하세요 오늘은 보조배터리를 소개할게요"], // 1번째 줄 (잘 말한 마지막 테이크)
  [16, "크기가 정말 작고 가벼워요"], // 2번째 줄
]);
const durations = new Map([["clip1", 20]]);

describe("splitScript", () => {
  it("줄바꿈과 문장 끝으로 나누고 빈 줄은 버린다", () => {
    expect(splitScript("안녕하세요. 반가워요!\n\n  오늘은 날씨가 좋아요? 네")).toEqual([
      "안녕하세요.",
      "반가워요!",
      "오늘은 날씨가 좋아요?",
      "네",
    ]);
    expect(splitScript("  \n ")).toEqual([]);
  });
});

describe("alignScript", () => {
  const matches = alignScript(SCRIPT, [t1], durations);

  it("대본 줄마다 영상에서 말한 구간을 찾고, 대본에 없는 말은 어느 줄에도 붙지 않는다", () => {
    expect(matches.map((m) => m.matched)).toEqual([true, true, true]);
    expect(matches[2]!.candidates[0]).toMatchObject({ clipId: "clip1" });
    expect(matches[2]!.candidates[0]!.start).toBeLessThan(1);
    expect(matches[1]!.candidates[0]!.start).toBeGreaterThan(15);
    const used = matches.flatMap((m) => m.candidates[0]!.text);
    expect(used.join(" ")).not.toContain("잠깐만요");
  });

  it("같은 줄을 여러 번 말했으면 후보가 여럿이고 완성된 마지막 테이크가 먼저다", () => {
    const first = matches[0]!;
    expect(first.candidates.length).toBeGreaterThanOrEqual(2);
    expect(first.candidates[0]!.start).toBeCloseTo(11.9, 1);
    expect(first.candidates[0]!.score).toBeGreaterThan(first.candidates[1]!.score);
  });

  it("영상에서 말하지 않은 줄은 찾지 못한 것으로 표시한다", () => {
    const m = alignScript(["전혀 다른 내용의 문장입니다 우주 탐사"], [t1], durations);
    expect(m[0]!.matched).toBe(false);
  });
});

describe("대본 순서대로 편집", () => {
  const matches = alignScript(SCRIPT, [t1], durations);

  it("타임라인은 영상에서 말한 순서가 아니라 대본 줄 순서다", () => {
    const tl = scriptTimeline(matches);
    expect(tl.map((s) => Math.round(s.start))).toEqual([12, 16, 0]);
  });

  it("자막은 음성 인식 글자가 아니라 대본 문장이고 4단어 이하로 말한 시간에 맞는다", () => {
    const tl = scriptTimeline(matches);
    const caps = buildScriptCaptions(tl, matches, [t1]);
    const text = caps.map((c) => c.text).join(" ");
    expect(text).toContain("보조배터리를 소개할게요."); // 인식된 글자가 아니라 대본의 글자(마침표 포함)
    // 대본 줄 순서(1→2→3)대로 자막이 나온다.
    expect(text.indexOf("소개할게요")).toBeLessThan(text.indexOf("가벼워요"));
    expect(text.indexOf("가벼워요")).toBeLessThan(text.indexOf("빠릅니다"));
    expect(text).toContain("크기가 정말 작고 가벼워요."); // 세 줄 모두 자막이 있다
    expect(text).toContain("충전 속도도 아주 빠릅니다.");
    expect(caps.every((c) => c.text.split(" ").length <= 4)).toBe(true);
    for (let i = 1; i < caps.length; i++) expect(caps[i]!.start).toBeGreaterThanOrEqual(caps[i - 1]!.end - 1e-6);
  });

  const clip = { id: "clip1", path: "c.mp4", duration: 20, width: 1080, height: 1920, rotation: 0, hasAudio: true };
  const plan = (timeline: { start: number; end: number }[]) =>
    EditPlan.parse({
      version: 1,
      type: "talking-head",
      description: "",
      clips: [clip],
      timeline: timeline.map((s) => ({ clipId: "clip1", ...s })),
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });

  it("scriptIssues: 빠진 줄과 어긋난 순서를 알려 준다", () => {
    const tl = scriptTimeline(matches).map(({ start, end }) => ({ start, end }));
    expect(scriptIssues(plan(tl), matches)).toEqual([]);

    const dropped = tl.slice(0, 2); // 3번째 줄(0초 근처)이 빠짐
    expect(scriptIssues(plan(dropped), matches).some((m) => m.includes("3번째 줄") && m.includes("빠졌"))).toBe(true);

    const spoken = [...tl].sort((a, b) => a.start - b.start); // 영상에서 말한 순서
    expect(scriptIssues(plan(spoken), matches).some((m) => m.includes("대본 순서와 다르다"))).toBe(true);
  });
});

describe("대본이 있는 계획", () => {
  const clip = { id: "clip1", path: "c.mp4", duration: 20, width: 1080, height: 1920, rotation: 0, hasAudio: true };
  const analysis: ClipAnalysis = { clip, silence: [], transcript: t1 };
  const input = (): PlannerInput => ({
    type: "talking-head",
    description: "",
    analyses: [analysis],
    maxDuration: 60,
    script: alignScript(SCRIPT, [t1], durations),
  });

  it("규칙 기반 계획도 대본 순서·대본 자막으로 만든다(AI 없이)", () => {
    const plan = fallbackPlan(input());
    expect(plan.timeline.map((s) => Math.round(s.start))).toEqual([12, 16, 0]);
    expect(plan.captions.map((c) => c.text).join(" ")).toContain("소개할게요.");
  });

  it("프롬프트에 대본과 후보가 들어가고, 시스템 규칙이 대본 순서를 따르라고 한다", () => {
    const prompt = buildUserPrompt(input());
    expect(prompt).toContain('"script"');
    expect(prompt).toContain("scriptMatches");
    expect(prompt).toContain("candidates");
    expect(buildUserPrompt({ ...input(), script: undefined })).not.toContain("scriptMatches");
    expect(buildSystemPrompt("talking-head")).toContain("대본 줄 순서대로");
  });

  const output = (timeline: PlannerOutput["timeline"]): PlannerOutput => ({
    timeline,
    corrections: [],
    emphasis: [],
    subtitleStyle: "clean",
    productName: "",
    cta: "",
    hookText: "",
    reasoning: "t",
  });

  it("AI 계획의 자막도 대본 문장으로 조립된다", () => {
    const plan = assemblePlan(
      input(),
      output([
        { clipId: "clip1", start: 11.9, end: 15.5, speed: 1 },
        { clipId: "clip1", start: 15.9, end: 19.5, speed: 1 },
        { clipId: "clip1", start: 0, end: 2.6, speed: 1 },
      ]),
    ) as { captions: { text: string }[] };
    expect(plan.captions.map((c) => c.text).join(" ")).toContain("소개할게요.");
  });

  it("AI 가 대본을 무시하면(순서가 어긋남) 검증 오류로 다시 만들게 한다", async () => {
    const bad = output([
      { clipId: "clip1", start: 0, end: 2.6, speed: 1 },
      { clipId: "clip1", start: 11.9, end: 15.5, speed: 1 },
      { clipId: "clip1", start: 15.9, end: 19.5, speed: 1 },
    ]);
    const good = output([
      { clipId: "clip1", start: 11.9, end: 15.5, speed: 1 },
      { clipId: "clip1", start: 15.9, end: 19.5, speed: 1 },
      { clipId: "clip1", start: 0, end: 2.6, speed: 1 },
    ]);
    const answers = [bad, good];
    const seen: (string[] | undefined)[] = [];
    const planner = {
      plan: async (i: PlannerInput) => {
        seen.push(i.feedback);
        return assemblePlan(i, answers.shift()!);
      },
    };
    const result = await planWithFallback(planner, input());
    expect(result.source).toBe("planner");
    expect(result.attempts).toBe(2);
    expect(seen[1]?.join(" ")).toContain("대본 순서와 다르다");
  });
});

describe("대본 내용은 하나도 덜어 내지 않는다", () => {
  const clip = { id: "clip1", path: "c.mp4", duration: 20, width: 1080, height: 1920, rotation: 0, hasAudio: true };
  const analysis: ClipAnalysis = { clip, silence: [], transcript: t1 };
  const script = alignScript(SCRIPT, [t1], durations);

  it("길이 상한을 넘으면 줄을 자르지 않고 배속으로 담는다", () => {
    const base = { type: "talking-head" as const, description: "", analyses: [analysis], script };
    const natural = fallbackPlan({ ...base, maxDuration: 60 });
    const total = natural.timeline.reduce((n, seg) => n + (seg.end - seg.start), 0);

    const fast = fallbackPlan({ ...base, maxDuration: Math.floor(total / 1.3), allowSpeedUp: true });
    expect(fast.timeline.map((seg) => Math.round(seg.start))).toEqual([12, 16, 0]);
    expect(fast.timeline.every((seg) => (seg.speed ?? 1) > 1)).toBe(true);
    expect(fast.captions.map((c) => c.text).join(" ")).toContain("충전 속도도 아주 빠릅니다.");
  });

  it("배속으로도 못 담거나 배속이 꺼져 있으면 이유를 알리는 오류를 낸다", () => {
    const tl = [{ clipId: "clip1", start: 0, end: 30 }];
    expect(() => fitScriptToDuration(tl, 10, true)).toThrow("대본 내용이 30초");
    expect(() => fitScriptToDuration(tl, 25, false)).toThrow("배속을 켜면");
    expect(fitScriptToDuration(tl, 30, false)).toBe(tl);
  });

  it("쉼을 걷어 내도 자막은 음성 인식 글자가 아니라 대본 문장이다", () => {
    const plan = EditPlan.parse({
      version: 1,
      type: "talking-head",
      description: "",
      clips: [clip],
      timeline: [{ clipId: "clip1", start: 11.9, end: 17.5 }],
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });
    const withSilence: ClipAnalysis = { ...analysis, silence: [{ start: 14, end: 15.5 }] };
    const next = tightenPlan(plan, [withSilence], [t1], script);
    expect(next.timeline.length).toBeGreaterThan(1);
    const text = next.captions.map((c) => c.text).join(" ");
    expect(text).toContain("소개할게요.");
  });
});
