import { describe, expect, it } from "vitest";
import { CAPTION_Y } from "../src/compose.js";
import type { Transcript } from "../src/providers.js";
import { applyRetakeChoices, detectRetakes, similarity } from "../src/retakes.js";
import { EditPlan } from "../src/schema.js";

/** 문장마다 { 시작, 단어들 } 을 주면 단어당 0.3초짜리 대본을 만든다. 문장 사이는 1초 쉰다. */
function transcript(clipId: string, sentences: [number, string][]): Transcript {
  const words = sentences.flatMap(([start, text]) =>
    text.split(" ").map((w, i) => ({ text: w, start: start + i * 0.3, end: start + i * 0.3 + 0.28 })),
  );
  return { clipId, language: "ko", text: words.map((w) => w.text).join(" "), words };
}

const t1 = transcript("clip1", [
  [0, "안녕하세요 오늘은 이 제"],
  [3, "안녕하세요 오늘은 이 제품을 소개해 드릴게요"],
  [8, "배터리가 정말 오래 갑니다"],
]);

describe("detectRetakes", () => {
  it("더듬고 다시 시작한 문장을 묶고 마지막(완성된) 테이크를 기본으로 고른다", () => {
    const groups = detectRetakes([t1], new Map([["clip1", 12]]));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.candidates.map((c) => c.start)).toEqual([0, 2.9]);
    expect(groups[0]!.picked).toBe(1);
  });

  it("반복이 없으면 묶음이 없다", () => {
    const t = transcript("clip1", [
      [0, "첫 번째 이야기를 합니다"],
      [4, "전혀 다른 내용입니다 배터리"],
    ]);
    expect(detectRetakes([t], new Map([["clip1", 10]]))).toEqual([]);
  });

  it("클립을 넘어서 반복된 말도 잡는다", () => {
    const a = transcript("clip1", [[0, "이 제품은 정말 가볍습니다"]]);
    const b = transcript("clip2", [[0, "이 제품은 정말 가볍습니다"]]);
    const groups = detectRetakes([a, b], new Map([["clip1", 5], ["clip2", 5]]));
    expect(groups[0]!.candidates.map((c) => c.clipId)).toEqual(["clip1", "clip2"]);
  });

  it("유사도는 같은 말이 1, 다른 말이 낮다", () => {
    expect(similarity("오늘은 이 제품", "오늘은 이 제품")).toBe(1);
    expect(similarity("오늘은 이 제품", "배터리가 오래 갑니다")).toBeLessThan(0.3);
  });
});

function planFor(timeline: { start: number; end: number }[]) {
  return EditPlan.parse({
    version: 1,
    type: "talking-head",
    description: "",
    clips: [{ id: "clip1", path: "/x.mp4", duration: 12, width: 1080, height: 1920, hasAudio: true }],
    timeline: timeline.map((s) => ({ clipId: "clip1", ...s })),
    captions: [],
    template: { id: "talking-head-basic", subtitleStyle: "clean" },
  });
}

describe("applyRetakeChoices", () => {
  const groups = detectRetakes([t1], new Map([["clip1", 12]]));

  it("고르지 않은 테이크 구간을 빼고 자막을 다시 만든다", () => {
    const plan = planFor([{ start: 0, end: 10 }]);
    const out = applyRetakeChoices(plan, groups, {}, [t1]);
    const first = groups[0]!.candidates[0]!;
    expect(out.timeline[0]!.start).toBeGreaterThanOrEqual(first.end - 1e-6);
    const text = out.captions.map((c) => c.text).join(" ");
    expect(text.match(/안녕하세요/g)).toHaveLength(1);
    expect(text).toContain("제품을");
  });

  it("처음 테이크를 고르면 마지막 테이크가 빠진다", () => {
    const plan = planFor([{ start: 0, end: 10 }]);
    const out = applyRetakeChoices(plan, groups, { g1: 0 }, [t1]);
    const text = out.captions.map((c) => c.text).join(" ");
    expect(text).not.toContain("제품을");
    expect(text).toContain("오늘은");
  });

  it("계획에서 빠져 있던 후보를 고르면 넣어 준다", () => {
    const plan = planFor([{ start: 8, end: 11 }]);
    const out = applyRetakeChoices(plan, groups, { g1: 1 }, [t1]);
    expect(out.timeline[0]!.start).toBeCloseTo(2.9, 1);
    expect(out.timeline.at(-1)!.end).toBe(11);
  });

  it("없는 후보 번호는 거절한다", () => {
    expect(() => applyRetakeChoices(planFor([{ start: 0, end: 10 }]), groups, { g1: 5 }, [t1])).toThrow();
  });
});

describe("자막 위치", () => {
  it("위·가운데·아래 순서로 y 가 커진다", () => {
    expect(CAPTION_Y.top).toBeLessThan(CAPTION_Y.middle);
    expect(CAPTION_Y.middle).toBeLessThan(CAPTION_Y.bottom);
  });
});
