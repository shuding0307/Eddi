import { describe, expect, it } from "vitest";
import { atempoChain, buildEditArgs } from "../src/edit.js";
import { buildCaptions, dropEvenly, fallbackPlan, spreadSegments } from "../src/fallback.js";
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
      clips: [clip("face", 30), clip("use", 12)],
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
