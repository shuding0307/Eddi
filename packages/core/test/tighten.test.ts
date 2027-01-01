import { describe, expect, it } from "vitest";
import { tightenPlan, tightenTimeline } from "../src/tighten.js";
import type { ClipAnalysis } from "../src/providers.js";
import { EditPlan } from "../src/schema.js";

const clip = (id: string, hasAudio = true) => ({
  id,
  path: `${id}.mp4`,
  duration: 20,
  width: 1080,
  height: 1920,
  rotation: 0,
  hasAudio,
});
const analysis = (id: string, silence: { start: number; end: number }[], hasAudio = true): ClipAnalysis => ({
  clip: clip(id, hasAudio),
  silence,
});

describe("tightenTimeline", () => {
  it("구간 가운데 쉬는 곳을 걷어 내 둘로 나누고, 배속은 이어받는다", () => {
    const a = analysis("a", [
      { start: 0, end: 1 },
      { start: 5, end: 6 },
      { start: 10, end: 20 },
    ]);
    expect(tightenTimeline([{ clipId: "a", start: 0, end: 12, speed: 1.2 }], [a])).toEqual([
      { clipId: "a", start: 0.94, end: 5.06, speed: 1.2 },
      { clipId: "a", start: 5.94, end: 10.06, speed: 1.2 },
    ]);
  });

  it("구간 바깥 말은 가져오지 않는다", () => {
    const a = analysis("a", [{ start: 0, end: 1 }, { start: 5, end: 20 }]);
    expect(tightenTimeline([{ clipId: "a", start: 2, end: 4 }], [a])).toEqual([{ clipId: "a", start: 2, end: 4 }]);
  });

  it("소리 없는 클립은 건드리지 않고, 전부 무음이어서 비면 원래 계획을 돌려준다", () => {
    const silent = analysis("s", [{ start: 0, end: 20 }], false);
    const seg = [{ clipId: "s", start: 1, end: 6 }];
    expect(tightenTimeline(seg, [silent])).toEqual(seg);

    const quiet = analysis("q", [{ start: 0, end: 20 }]);
    const seg2 = [{ clipId: "q", start: 1, end: 6 }];
    expect(tightenTimeline(seg2, [quiet])).toEqual(seg2);
  });
});

describe("tightenPlan", () => {
  const base = (timeline: EditPlan["timeline"]) =>
    EditPlan.parse({
      version: 1,
      type: "talking-head",
      description: "",
      clips: [clip("a")],
      timeline,
      captions: [],
      template: { id: "t", subtitleStyle: "clean" },
    });

  it("컷이 그대로면 계획을 그대로 돌려주고, 바뀌면 새 컷에 맞춰 자막을 다시 만든다", () => {
    const a = analysis("a", [{ start: 0, end: 1 }, { start: 5, end: 6 }, { start: 10, end: 20 }]);
    const words = [
      { text: "하나", start: 1.2, end: 1.6 },
      { text: "둘", start: 6.2, end: 6.6 },
    ];
    const transcripts = [{ clipId: "a", language: "ko", text: "하나 둘", words }];

    const tight = base([{ clipId: "a", start: 0.94, end: 5.06 }, { clipId: "a", start: 5.94, end: 10.06 }]);
    expect(tightenPlan(tight, [a], transcripts)).toBe(tight);

    const loose = base([{ clipId: "a", start: 0, end: 12 }]);
    const next = tightenPlan(loose, [a], transcripts);
    expect(next.timeline).toHaveLength(2);
    expect(next.captions.length).toBeGreaterThan(0);
    // 두 번째 말은 쉼이 빠진 만큼 앞으로 당겨진다.
    expect(next.captions.at(-1)!.start).toBeLessThan(6.2);
  });
});
