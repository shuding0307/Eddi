import { describe, expect, it } from "vitest";
import { buildCaptions, fallbackPlan, speechSegments } from "../src/fallback.js";
import { MockPlanner, MockStt } from "../src/mocks.js";
import { planWithFallback } from "../src/plan.js";
import type { ClipAnalysis, PlannerInput, PlannerProvider } from "../src/providers.js";
import { MAX_DURATION_SEC, timelineDuration } from "../src/schema.js";

const clip = (id: string, duration: number, hasAudio = true) => ({
  id,
  path: `${id}.mp4`,
  duration,
  width: 1920,
  height: 1080,
  rotation: 0,
  hasAudio,
});

const analysis = (id: string, duration: number, silence: { start: number; end: number }[]): ClipAnalysis => ({
  clip: clip(id, duration),
  silence,
});

const input = (
  analyses: ClipAnalysis[],
  type: PlannerInput["type"] = "talking-head",
): PlannerInput => ({ type, description: "테스트", analyses, maxDuration: MAX_DURATION_SEC });

describe("speechSegments", () => {
  it("keeps spoken parts with padding and merges close ones", () => {
    const a = analysis("a", 20, [
      { start: 0, end: 2 },
      { start: 6, end: 6.3 },
      { start: 10, end: 20 },
    ]);
    // 2~6, 6.3~10 사이 0.3초 무음도 자른다 (여유 0.06 씩을 붙여도 0.18초 떨어져 있다).
    expect(speechSegments(a)).toEqual([
      { clipId: "a", start: 1.94, end: 6.06 },
      { clipId: "a", start: 6.24, end: 10.06 },
    ]);
  });

  it("merges only pauses too short to cut", () => {
    const a = analysis("a", 20, [
      { start: 0, end: 2 },
      { start: 6, end: 6.2 },
      { start: 10, end: 20 },
    ]);
    // 0.2초 쉼은 여유를 붙이면 0.08초만 남아 하나로 이어 둔다.
    expect(speechSegments(a)).toEqual([{ clipId: "a", start: 1.94, end: 10.06 }]);
  });

  it("drops fragments shorter than the minimum", () => {
    const a = analysis("a", 10, [
      { start: 0, end: 4 },
      { start: 4.1, end: 10 },
    ]);
    expect(speechSegments(a)).toEqual([]);
  });
});

describe("buildCaptions", () => {
  const transcript = {
    clipId: "a",
    language: "ko",
    text: "",
    words: [
      { text: "안녕하세요", start: 2, end: 2.6 },
      { text: "오늘은", start: 2.7, end: 3.1 },
      { text: "제품을", start: 5.0, end: 5.4 },
      { text: "소개합니다", start: 5.5, end: 6.2 },
      { text: "밖의말", start: 30, end: 30.5 },
    ],
  };

  it("maps words onto the edited timeline and breaks at pauses", () => {
    const caps = buildCaptions([transcript], [{ clipId: "a", start: 1.5, end: 7 }]);
    expect(caps).toEqual([
      { start: 0.5, end: 1.6, text: "안녕하세요 오늘은" },
      { start: 3.5, end: 4.7, text: "제품을 소개합니다" },
    ]);
  });

  it("accounts for earlier segments when offsetting", () => {
    const caps = buildCaptions(
      [transcript],
      [
        { clipId: "x", start: 0, end: 3 },
        { clipId: "a", start: 2, end: 3.5 },
      ],
    );
    expect(caps[0]).toEqual({ start: 3, end: 4.1, text: "안녕하세요 오늘은" });
  });

  it("splits long runs into groups of at most four words", () => {
    const words = Array.from({ length: 9 }, (_, i) => ({
      text: `w${i}`,
      start: i * 0.3,
      end: i * 0.3 + 0.25,
    }));
    const caps = buildCaptions(
      [{ clipId: "a", language: "ko", text: "", words }],
      [{ clipId: "a", start: 0, end: 3 }],
    );
    expect(caps.map((c) => c.text.split(" ").length)).toEqual([4, 4, 1]);
  });
});

describe("fallbackPlan", () => {
  it("concatenates clips in upload order and removes silence", () => {
    const plan = fallbackPlan(
      input([
        analysis("a", 12, [{ start: 0, end: 2 }, { start: 8, end: 12 }]),
        analysis("b", 10, [{ start: 0, end: 1 }]),
      ]),
    );
    expect(plan.timeline.map((s) => s.clipId)).toEqual(["a", "b"]);
    expect(plan.timeline[0]!.start).toBeGreaterThan(1.5);
    expect(timelineDuration(plan.timeline)).toBeLessThan(22);
  });

  it("never exceeds the 60 second limit", () => {
    const plan = fallbackPlan(input([analysis("a", 200, []), analysis("b", 200, [])]));
    expect(timelineDuration(plan.timeline)).toBeLessThanOrEqual(MAX_DURATION_SEC);
  });

  it("skips fully silent clips for talking-head but uses silent product-demo clips across their whole length", () => {
    const silent = analysis("s", 30, [{ start: 0, end: 30 }]);
    const talk = analysis("t", 10, []);
    const head = fallbackPlan(input([talk, silent], "talking-head"));
    expect(head.timeline.map((s) => s.clipId)).toEqual(["t"]);

    const demo = fallbackPlan(input([talk, silent], "product-demo"));
    expect(demo.timeline.map((s) => s.clipId)).toEqual(["t", "s"]);
    // 30초 무음 클립이 예산(60초 / 2클립 = 30초) 안이라 통째로 쓰인다. 앞 5초만 쓰지 않는다.
    expect(demo.timeline[1]).toMatchObject({ start: 0, end: 30 });
  });

  it("still produces a plan when everything is silent", () => {
    const plan = fallbackPlan(input([analysis("s", 8, [{ start: 0, end: 8 }])]));
    expect(plan.timeline).toEqual([{ clipId: "s", start: 0, end: 8 }]);
  });

  it("builds captions from the transcript", async () => {
    const stt = new MockStt({
      a: {
        clipId: "a",
        language: "ko",
        text: "안녕하세요",
        words: [{ text: "안녕하세요", start: 2.2, end: 2.8 }],
      },
    });
    const a = analysis("a", 10, [{ start: 0, end: 2 }]);
    a.transcript = await stt.transcribe({ clip: a.clip });
    const plan = fallbackPlan(input([a]));
    expect(plan.captions).toHaveLength(1);
    expect(plan.captions[0]!.text).toBe("안녕하세요");
  });
});

describe("planWithFallback", () => {
  const base = input([analysis("a", 10, [{ start: 0, end: 1 }])]);

  it("accepts a valid planner result on the first try", async () => {
    const result = await planWithFallback(new MockPlanner(), base);
    expect(result.source).toBe("planner");
    expect(result.attempts).toBe(1);
  });

  it("retries after an invalid result and then succeeds", async () => {
    let calls = 0;
    const flaky: PlannerProvider = {
      async plan(i) {
        calls++;
        return calls < 3 ? { nope: true } : fallbackPlan(i);
      },
    };
    const result = await planWithFallback(flaky, base);
    expect(result.source).toBe("planner");
    expect(result.attempts).toBe(3);
    expect(result.errors).toHaveLength(2);
  });

  it("passes earlier validation errors to the planner as feedback", async () => {
    const seen: (string[] | undefined)[] = [];
    const planner: PlannerProvider = {
      async plan(i) {
        seen.push(i.feedback);
        return seen.length < 2 ? { nope: true } : fallbackPlan(i);
      },
    };
    await planWithFallback(planner, base);
    expect(seen[0]).toBeUndefined();
    expect(seen[1]).toHaveLength(1);
  });

  it("falls back to the rule-based plan when the planner keeps failing", async () => {
    const broken: PlannerProvider = {
      async plan() {
        throw new Error("rate limited");
      },
    };
    const result = await planWithFallback(broken, base, 2);
    expect(result.source).toBe("fallback");
    expect(result.errors[0]).toContain("rate limited");
    expect(result.plan.timeline.length).toBeGreaterThan(0);
  });

  it("rejects planner output that violates the schema (clip overrun)", async () => {
    const overrun: PlannerProvider = {
      async plan(i) {
        const p = fallbackPlan(i);
        return { ...p, timeline: [{ clipId: "a", start: 0, end: 99 }] };
      },
    };
    const result = await planWithFallback(overrun, base, 1);
    expect(result.source).toBe("fallback");
    expect(result.errors[0]).toContain("exceeds clip duration");
  });
});
