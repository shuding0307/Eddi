import { describe, expect, it } from "vitest";
import { atempoChain, buildEditArgs } from "../src/edit.js";
import { FIT_MAX_SPEEDUP, buildCaptions, dropEvenly, fallbackPlan, fitToDuration, spreadSegments } from "../src/fallback.js";
import { GeminiOrientationDetector } from "../src/gemini/orientation.js";
import type { GeminiRequest, GeminiResponse } from "../src/gemini/client.js";
import { applyTurn, turnFilter } from "../src/orient.js";
import { planWithFallback, typeIssues } from "../src/plan.js";
import type { ClipAnalysis, PlannerInput, PlannerProvider } from "../src/providers.js";
import { EditPlan, MAX_DURATION_SEC, timelineDuration } from "../src/schema.js";

const clip = (id: string, duration: number) => ({
  id,
  path: `${id}.mp4`,
  duration,
  width: 1920,
  height: 1080,
  rotation: 0,
  hasAudio: true,
});

const input = (analyses: ClipAnalysis[], type: PlannerInput["type"], extra: Partial<PlannerInput> = {}): PlannerInput => ({
  type,
  description: "테스트",
  analyses,
  maxDuration: MAX_DURATION_SEC,
  ...extra,
});

const words = (clipId: string, from: number) => ({
  clipId,
  language: "ko",
  text: "a b c",
  words: [
    { text: "하나", start: from, end: from + 0.5 },
    { text: "둘", start: from + 0.6, end: from + 1.1 },
  ],
});

describe("배속", () => {
  it("atempo 는 2배를 넘으면 여러 번 이어 붙인다", () => {
    expect(atempoChain(1.5)).toBe("atempo=1.5000");
    expect(atempoChain(3)).toBe("atempo=2,atempo=1.5000");
    expect(atempoChain(4)).toBe("atempo=2,atempo=2.0000");
  });

  it("FFmpeg 인자에 영상·음성 배속이 들어가고 무음 클립도 길이가 맞는다", () => {
    const plan = EditPlan.parse({
      version: 1,
      type: "product-demo",
      description: "x",
      clips: [clip("a", 20), { ...clip("b", 20), hasAudio: false }],
      timeline: [
        { clipId: "a", start: 0, end: 6, speed: 2 },
        { clipId: "b", start: 0, end: 8, speed: 2 },
      ],
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });
    const graph = buildEditArgs(plan, "out.mp4")[buildEditArgs(plan, "out.mp4").indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("setpts=PTS/2");
    expect(graph).toContain("atempo=2.0000");
    expect(graph).toContain("atrim=duration=4.000");
  });

  it("스키마는 배속을 반영한 길이로 상한을 검사한다", () => {
    const make = (end: number, speed: number, maxDuration: number) =>
      EditPlan.safeParse({
        version: 1,
        type: "product-demo",
        description: "x",
        clips: [clip("a", 100)],
        timeline: [{ clipId: "a", start: 0, end, speed }],
        maxDuration,
        captions: [],
        template: { id: "t", subtitleStyle: "clean" },
      });
    expect(make(40, 2, 20).success).toBe(true); // 출력 20초
    expect(make(40, 1, 20).success).toBe(false); // 출력 40초 > 20초
    expect(make(40, 5, 20).success).toBe(false); // 최대 배속 초과
  });

  it("자막 시각은 배속된 구간의 출력 시간으로 옮겨진다", () => {
    const caps = buildCaptions([words("a", 4)], [{ clipId: "a", start: 4, end: 6, speed: 2 }]);
    expect(caps[0]).toMatchObject({ start: 0, end: 0.55 });
    expect(timelineDuration([{ clipId: "a", start: 4, end: 6, speed: 2 }])).toBe(1);
  });
});

describe("회전 보정", () => {
  it("각도별 transpose 필터", () => {
    expect(turnFilter(undefined)).toBe("");
    expect(turnFilter(0)).toBe("");
    expect(turnFilter(90)).toBe("transpose=1");
    expect(turnFilter(270)).toBe("transpose=2");
    expect(turnFilter(180)).toBe("transpose=1,transpose=1");
  });

  it("90도면 가로가 세로로 바뀐다", () => {
    const turned = applyTurn(clip("a", 10), 90);
    expect([turned.width, turned.height, turned.turn]).toEqual([1080, 1920, 90]);
    expect(applyTurn(clip("a", 10), 180).width).toBe(1920);
  });

  it("편집 필터는 크롭 전에 회전한다", () => {
    const plan = EditPlan.parse({
      version: 1,
      type: "talking-head",
      description: "x",
      clips: [applyTurn(clip("a", 10), 90)],
      timeline: [{ clipId: "a", start: 0, end: 5 }],
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });
    const args = buildEditArgs(plan, "o.mp4");
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph.indexOf("transpose=1")).toBeGreaterThan(0);
    expect(graph.indexOf("transpose=1")).toBeLessThan(graph.indexOf("scale="));
  });

  it("Gemini 감지기는 4방향 후보를 보여 주고 고른 번호를 각도로 바꾼다", async () => {
    const calls: GeminiRequest[] = [];
    const create = async (req: GeminiRequest): Promise<GeminiResponse> => {
      calls.push(req);
      return {
        text: JSON.stringify({ upright: 4, reason: "글자가 바르게 읽힘" }),
        candidates: [{ finishReason: "STOP" }],
      };
    };
    const asked: (number | undefined)[] = [];
    const d = new GeminiOrientationDetector({ create }, async (c) => {
      asked.push(c.turn);
      return [Buffer.from(`f${c.turn}a`), Buffer.from(`f${c.turn}b`)];
    });
    expect(await d.detect(clip("a", 10))).toEqual({ clipId: "a", turn: 270, reason: "글자가 바르게 읽힘" });
    expect([...asked].sort((x, y) => (x ?? 0) - (y ?? 0))).toEqual([0, 90, 180, 270]);
    const parts = calls[0]!.contents[0]!.parts;
    expect(parts.filter((p) => "inlineData" in p)).toHaveLength(8); // 프레임 2 × 후보 4
    expect(calls[0]!.config?.responseMimeType).toBe("application/json");
  });
});

describe("영상 길이", () => {
  it("규칙 기반 계획은 사용자가 정한 상한을 넘지 않는다", () => {
    const a: ClipAnalysis = { clip: clip("a", 90), silence: [] };
    const plan = fallbackPlan(input([a], "talking-head", { maxDuration: 15 }));
    expect(timelineDuration(plan.timeline)).toBeLessThanOrEqual(15 + 1e-6);
    expect(plan.maxDuration).toBe(15);
  });

  it("배속 구간도 출력 길이 기준으로 자른다", () => {
    const a: ClipAnalysis = { clip: clip("a", 60), silence: [{ start: 0, end: 60 }] };
    const plan = fallbackPlan(input([a], "product-demo", { maxDuration: 5, allowSpeedUp: true }));
    expect(plan.timeline[0]!.speed).toBe(2);
    expect(timelineDuration(plan.timeline)).toBeLessThanOrEqual(5 + 1e-6);
  });
});

describe("제품 시연 배속", () => {
  const silentClip: ClipAnalysis = { clip: clip("b", 30), silence: [{ start: 0, end: 30 }] };
  const speaking: ClipAnalysis = { clip: clip("a", 10), silence: [{ start: 0, end: 1 }], transcript: words("a", 2) };

  it("말 없는 클립만 배속하고 말하는 구간은 그대로 둔다", () => {
    const plan = fallbackPlan(input([speaking, silentClip], "product-demo", { allowSpeedUp: true }));
    const speeds = plan.timeline.map((s) => [s.clipId, s.speed ?? 1]);
    expect(speeds[0]).toEqual(["a", 1]);
    expect(speeds.slice(1).every(([id, sp]) => id === "b" && sp === 2)).toBe(true);
  });

  it("allowSpeedUp 이 꺼져 있으면 배속하지 않는다", () => {
    const plan = fallbackPlan(input([speaking, silentClip], "product-demo", { allowSpeedUp: false }));
    expect(plan.timeline.every((s) => s.speed === undefined)).toBe(true);
  });
});

describe("반응형 훅", () => {
  const face: ClipAnalysis = {
    clip: clip("face", 30),
    silence: [{ start: 0, end: 1 }, { start: 14, end: 20 }],
    transcript: words("face", 2),
  };
  const use: ClipAnalysis = { clip: clip("use", 12), silence: [{ start: 0, end: 12 }] };

  it("규칙 기반 계획은 가장 길게 말한 구간의 앞 3초를 맨 앞에 둔다", () => {
    const plan = fallbackPlan(input([face, use], "reaction"));
    const first = plan.timeline[0]!;
    expect(first.clipId).toBe("face");
    expect(first.end - first.start).toBeLessThanOrEqual(3 + 1e-6);
    expect(plan.timeline.length).toBeGreaterThanOrEqual(3);
  });

  it("첫 구간이 5초를 넘으면 재시도하게 오류를 낸다", async () => {
    const make = (end: number) => ({
      version: 1,
      type: "reaction",
      description: "x",
      clips: [clip("face", 12), clip("use", 12)],
      timeline: [
        { clipId: "face", start: 0, end },
        { clipId: "use", start: 0, end: 5 },
      ],
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });
    expect(typeIssues(EditPlan.parse(make(9)))).toHaveLength(1);
    expect(typeIssues(EditPlan.parse(make(3)))).toHaveLength(0);

    let calls = 0;
    const planner: PlannerProvider = {
      plan: async (i) => {
        calls++;
        expect(calls === 1 || (i.feedback?.join(" ") ?? "").includes("훅")).toBe(true);
        return make(calls === 1 ? 9 : 3);
      },
    };
    const r = await planWithFallback(planner, input([face, use], "reaction"));
    expect(r.source).toBe("planner");
    expect(r.attempts).toBe(2);
  });
});

describe("밀리초 반올림", () => {
  it("클립 길이보다 1ms 넘는 구간은 허용한다", () => {
    const r = EditPlan.safeParse({
      version: 1,
      type: "talking-head",
      description: "x",
      clips: [{ ...clip("a", 1.996916) }],
      timeline: [{ clipId: "a", start: 0, end: 1.997 }],
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });
    expect(r.success).toBe(true);
  });
});

describe("제품 시연은 클립 전체를 골고루 보여 준다", () => {
  it("spreadSegments: 처음부터 끝까지 같은 간격으로 조각을 놓는다", () => {
    const segs = spreadSegments("a", 100, 12, 2);
    expect(segs).toHaveLength(4);
    expect(segs[0]!.start).toBe(0);
    expect(segs[segs.length - 1]!.end).toBeCloseTo(100, 1);
    const gaps = segs.slice(1).map((s, i) => s.start - segs[i]!.end);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01);
    expect(timelineDuration(segs)).toBeCloseTo(12, 1);
  });

  it("spreadSegments: 짧은 클립은 통째로 쓴다", () => {
    expect(spreadSegments("a", 5, 12, 2)).toEqual([{ clipId: "a", start: 0, end: 5, speed: 2 }]);
    expect(spreadSegments("a", 5, 12)).toEqual([{ clipId: "a", start: 0, end: 5 }]);
  });

  it("긴 말 없는 클립도 규칙 기반 계획이 끝부분까지 닿는다", () => {
    const a: ClipAnalysis = { clip: clip("a", 100), silence: [{ start: 0, end: 100 }] };
    for (const allowSpeedUp of [true, false]) {
      const plan = fallbackPlan(input([a], "product-demo", { maxDuration: 30, allowSpeedUp }));
      const reach = Math.max(...plan.timeline.map((s) => s.end));
      expect(reach).toBeGreaterThan(85);
      expect(plan.timeline.length).toBeGreaterThanOrEqual(4);
      expect(timelineDuration(plan.timeline)).toBeLessThanOrEqual(30 + 1e-6);
    }
  });

  it("상한을 넘으면 뒤를 자르지 않고 구간을 고르게 덜어 내며 처음과 끝은 남긴다", () => {
    const segs = Array.from({ length: 6 }, (_, i) => ({ clipId: "a", start: i * 10, end: i * 10 + 5 }));
    const kept = dropEvenly(segs, 17);
    expect(kept[0]).toBe(segs[0]);
    expect(kept[kept.length - 1]).toBe(segs[5]);
    expect(timelineDuration(kept)).toBeLessThanOrEqual(17);
    expect(dropEvenly(segs, 100)).toBe(segs);
  });

  it("플래너가 긴 클립의 앞부분만 쓰면 검증 오류로 재시도시킨다", () => {
    const make = (end: number) =>
      EditPlan.parse({
        version: 1,
        type: "product-demo",
        description: "x",
        clips: [clip("a", 100), clip("b", 10)],
        timeline: [
          { clipId: "a", start: 0, end, speed: 4 },
          { clipId: "b", start: 0, end: 5 },
        ],
        captions: [],
        template: { id: "t", subtitleStyle: "clean" },
      });
    expect(typeIssues(make(30))[0]).toContain("골고루");
    expect(typeIssues(make(80))).toHaveLength(0);
  });
});

describe("반응형의 시연(사용) 클립", () => {
  // 실제 사례: 100초짜리 게임 화면. 말하는 구간은 2% 뿐인데 음성 인식이 "뱃볼의" 같은 말을 지어냈다.
  const mumble = {
    clipId: "demo",
    language: "ko",
    text: "뱃볼의",
    words: [{ text: "뱃볼의", start: 15, end: 16.26 }],
  };
  const demo = (): ClipAnalysis => ({
    clip: clip("demo", 100),
    silence: [{ start: 0, end: 15 }, { start: 16.1, end: 100 }],
    transcript: mumble,
  });
  const face = (): ClipAnalysis => ({
    clip: clip("face", 8),
    silence: [{ start: 0, end: 0.5 }],
    transcript: words("face", 1),
  });

  it("말이 거의 없는 긴 클립은 시연 화면으로 본다", async () => {
    const { isDemoClip } = await import("../src/demo.js");
    expect(isDemoClip(demo())).toBe(true);
    expect(isDemoClip(face())).toBe(false);
    // 길어도 계속 말하는 클립은 시연이 아니다.
    expect(isDemoClip({ clip: clip("talk", 100), silence: [] })).toBe(false);
  });

  it("규칙 기반 계획: 앞 몇 초만 쓰지 않고 클립 전체에서 뽑아 배속하며, 훅은 얼굴 클립에서 뽑는다", () => {
    const plan = fallbackPlan(input([face(), demo()], "reaction", { maxDuration: 15, allowSpeedUp: true }));
    const demoSegs = plan.timeline.filter((s) => s.clipId === "demo");
    expect(Math.max(...demoSegs.map((s) => s.end))).toBeGreaterThan(85);
    expect(demoSegs.every((s) => s.speed === 2)).toBe(true);
    expect(plan.timeline[0]!.clipId).toBe("face");
    expect(timelineDuration(plan.timeline)).toBeLessThanOrEqual(15 + 1e-6);
  });

  it("배속을 끄면 1배속으로 골고루 뽑는다", () => {
    const plan = fallbackPlan(input([face(), demo()], "reaction", { maxDuration: 15, allowSpeedUp: false }));
    const demoSegs = plan.timeline.filter((s) => s.clipId === "demo");
    expect(Math.max(...demoSegs.map((s) => s.end))).toBeGreaterThan(60);
    expect(demoSegs.every((s) => s.speed === undefined)).toBe(true);
  });

  it("플래너가 시연 클립 앞부분만, 1배속으로만 쓰면 검증 오류로 되돌린다", () => {
    const make = (end: number, speed?: number, start = 0) =>
      EditPlan.parse({
        version: 1,
        type: "reaction",
        description: "x",
        clips: [clip("face", 8), clip("demo", 100)],
        timeline: [
          { clipId: "face", start: 0, end: 3 },
          { clipId: "demo", start, end, ...(speed ? { speed } : {}) },
        ],
        captions: [],
        template: { id: "t", subtitleStyle: "clean" },
      });
    const ctx = { analyses: [face(), demo()], allowSpeedUp: true };
    const issues = typeIssues(make(10), ctx);
    expect(issues.some((m) => m.includes("골고루"))).toBe(true);
    expect(issues.some((m) => m.includes("배속"))).toBe(true);
    // 끝까지 골고루 닿고 배속했으면 통과. 배속이 꺼져 있으면 배속 검사는 하지 않는다.
    expect(typeIssues(make(80, 3), ctx)).toEqual([]);
    expect(typeIssues(make(66, undefined, 60), { ...ctx, allowSpeedUp: false })).toEqual([]);
  });
});


describe("유형과 상관없이 긴 클립은 전체에서 쓴다", () => {
  const talk = (duration: number): ClipAnalysis => ({
    clip: clip("talk", duration),
    // 계속 말하는 긴 클립: 문장이 6초 간격으로 이어진다.
    silence: Array.from({ length: Math.floor(duration / 6) }, (_, i) => ({ start: i * 6 + 3, end: i * 6 + 6 })),
  });

  it("말하는 긴 클립을 상한에 맞출 때 뒤를 자르지 않고 처음부터 끝까지 고르게 남긴다", () => {
    const plan = fallbackPlan(input([talk(120)], "talking-head", { maxDuration: 30 }));
    expect(timelineDuration(plan.timeline)).toBeLessThanOrEqual(30 + 1e-6);
    expect(plan.timeline[0]!.start).toBeLessThan(10);
    expect(Math.max(...plan.timeline.map((s) => s.end))).toBeGreaterThan(100);
  });

  it("플래너가 어떤 유형이든 긴 클립의 앞부분만 쓰면 검증 오류로 되돌린다", () => {
    const make = (type: "talking-head" | "reaction" | "product-demo", end: number) =>
      EditPlan.parse({
        version: 1,
        type,
        description: "x",
        clips: [clip("talk", 100)],
        timeline: [{ clipId: "talk", start: 0, end }],
        captions: [],
        template: { id: "t", subtitleStyle: "clean" },
      });
    for (const type of ["talking-head", "reaction", "product-demo"] as const) {
      expect(typeIssues(make(type, 20)).some((m) => m.includes("골고루"))).toBe(true);
    }
    expect(typeIssues(make("talking-head", 60)).some((m) => m.includes("골고루"))).toBe(false);
  });
});

describe("fitToDuration (올린 클립을 최대한 다 쓰기)", () => {
  const seg = (clipId: string, start: number, end: number, speed?: number) => ({
    clipId,
    start,
    end,
    ...(speed ? { speed } : {}),
  });
  const total = (segs: { start: number; end: number; speed?: number }[]) =>
    segs.reduce((n, s) => n + (s.end - s.start) / (s.speed ?? 1), 0);

  it("상한 안이면 그대로 둔다", () => {
    const segs = [seg("a", 0, 5), seg("b", 0, 5)];
    expect(fitToDuration(segs, 10, true)).toBe(segs);
  });

  it("조금 넘으면 모든 구간을 같은 비율로 배속해서 하나도 덜어 내지 않는다", () => {
    const segs = [seg("a", 0, 10), seg("b", 0, 10), seg("c", 0, 10)];
    const fit = fitToDuration(segs, 25, true);
    expect(fit).toHaveLength(3);
    expect(fit.every((s) => s.speed! > 1 && s.speed! <= FIT_MAX_SPEEDUP)).toBe(true);
    expect(total(fit)).toBeLessThanOrEqual(25 + 1e-6);
  });

  it("이미 배속인 구간은 곱하고, 배속을 끄면 쓰지 않는다", () => {
    expect(fitToDuration([seg("a", 0, 20, 2), seg("b", 0, 12)], 20, true)[0]!.speed).toBeGreaterThan(2);
    expect(fitToDuration([seg("a", 0, 10), seg("b", 0, 10)], 15, false).every((s) => s.speed === undefined)).toBe(true);
  });

  it("배속으로도 모자라면 구간이 많은 클립에서 덜고, 클립마다 하나는 남긴다", () => {
    const segs = [seg("a", 0, 6), seg("a", 10, 16), seg("a", 20, 26), seg("a", 30, 36), seg("b", 0, 6), seg("c", 0, 6)];
    const fit = fitToDuration(segs, 14, true);
    expect(new Set(fit.map((s) => s.clipId))).toEqual(new Set(["a", "b", "c"]));
    expect(fit[0]).toEqual(expect.objectContaining({ clipId: "a", start: 0 }));
    expect(total(fit)).toBeLessThanOrEqual(14 + 1e-6);
  });

  it("클립마다 구간 하나뿐이어도 클립을 빼지 않고 같은 비율로 줄인다", () => {
    const segs = [seg("a", 0, 20), seg("b", 0, 20), seg("c", 0, 20)];
    const fit = fitToDuration(segs, 15, false);
    expect(fit.map((s) => s.clipId)).toEqual(["a", "b", "c"]);
    expect(total(fit)).toBeLessThanOrEqual(15 + 1e-6);
  });
});

describe("올린 클립 전부 쓰기 (기본 계획과 검증)", () => {
  const talk = (id: string, seconds: number): ClipAnalysis => ({
    clip: { ...clip(id, seconds), hasAudio: true },
    silence: [],
  });

  it("말하는 클립이 길이 상한을 넘어도 모든 클립이 들어가고, 배속을 켜면 구간을 덜지 않는다", () => {
    const analyses = [talk("a", 20), talk("b", 20), talk("c", 20)];
    const base = { type: "talking-head" as const, description: "", analyses, maxDuration: 50 };

    const fast = fallbackPlan({ ...base, allowSpeedUp: true });
    expect(new Set(fast.timeline.map((s) => s.clipId))).toEqual(new Set(["a", "b", "c"]));
    expect(timelineDuration(fast.timeline)).toBeLessThanOrEqual(50 + 1e-6);
    expect(fast.timeline.every((s) => (s.speed ?? 1) <= FIT_MAX_SPEEDUP + 1e-9)).toBe(true);
    expect(fast.timeline.some((s) => (s.speed ?? 1) > 1)).toBe(true);

    const slow = fallbackPlan({ ...base, allowSpeedUp: false });
    expect(new Set(slow.timeline.map((s) => s.clipId))).toEqual(new Set(["a", "b", "c"]));
    expect(slow.timeline.every((s) => s.speed === undefined)).toBe(true);
    expect(timelineDuration(slow.timeline)).toBeLessThanOrEqual(50 + 1e-6);
  });

  it("AI 계획이 클립을 통째로 빼면 피드백을 준다 (말 없는 토킹헤드 클립은 제외)", () => {
    const analyses = [talk("a", 10), talk("b", 10), { clip: clip("c", 10), silence: [{ start: 0, end: 10 }] } as ClipAnalysis];
    const plan = (type: "talking-head" | "product-demo") =>
      EditPlan.parse({
        version: 1,
        type,
        description: "",
        clips: analyses.map((a) => a.clip),
        timeline: [{ clipId: "a", start: 0, end: 5 }],
        captions: [],
        template: { id: "t", subtitleStyle: "clean" },
      });
    const th = typeIssues(plan("talking-head"), { analyses });
    expect(th.some((m) => m.startsWith("b:"))).toBe(true);
    expect(th.some((m) => m.startsWith("c:"))).toBe(false);
    expect(typeIssues(plan("product-demo"), { analyses }).some((m) => m.startsWith("c:"))).toBe(true);
  });
});
