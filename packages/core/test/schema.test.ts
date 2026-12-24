import { describe, expect, it } from "vitest";
import { EditPlan, timelineDuration } from "../src/schema.js";

const base = () => ({
  version: 1 as const,
  type: "talking-head" as const,
  description: "신제품 리뷰",
  clips: [
    { id: "a", path: "a.mp4", duration: 20, width: 1920, height: 1080 },
    { id: "b", path: "b.mp4", duration: 10, width: 1080, height: 1920 },
  ],
  timeline: [
    { clipId: "a", start: 2, end: 12 },
    { clipId: "b", start: 0, end: 5 },
  ],
  captions: [
    { start: 0, end: 4, text: "안녕하세요" },
    { start: 4, end: 9, text: "오늘은 제품을 소개합니다" },
  ],
  template: { id: "default", subtitleStyle: "clean" as const },
});

describe("EditPlan", () => {
  it("accepts a valid plan and fills defaults", () => {
    const plan = EditPlan.parse(base());
    expect(plan.clips[0]?.rotation).toBe(0);
    expect(plan.clips[0]?.hasAudio).toBe(true);
    expect(timelineDuration(plan.timeline)).toBe(15);
  });

  it("rejects unknown clipId", () => {
    const p = base();
    p.timeline[0]!.clipId = "zzz";
    expect(EditPlan.safeParse(p).success).toBe(false);
  });

  it("rejects a segment that runs past the clip", () => {
    const p = base();
    p.timeline[1]!.end = 11;
    expect(EditPlan.safeParse(p).success).toBe(false);
  });

  it("rejects end <= start", () => {
    const p = base();
    p.timeline[0] = { clipId: "a", start: 5, end: 5 };
    expect(EditPlan.safeParse(p).success).toBe(false);
  });

  it("rejects total duration over 60s", () => {
    const p = base();
    p.clips[0]!.duration = 100;
    p.timeline = [{ clipId: "a", start: 0, end: 61 }];
    p.captions = [];
    expect(EditPlan.safeParse(p).success).toBe(false);
  });

  it("rejects overlapping captions", () => {
    const p = base();
    p.captions[1]!.start = 3;
    expect(EditPlan.safeParse(p).success).toBe(false);
  });

  it("rejects captions beyond the timeline", () => {
    const p = base();
    p.captions[1]!.end = 16;
    expect(EditPlan.safeParse(p).success).toBe(false);
  });

  it("rejects duplicate clip ids and empty timeline", () => {
    const dup = base();
    dup.clips[1]!.id = "a";
    expect(EditPlan.safeParse(dup).success).toBe(false);

    const empty = base();
    empty.timeline = [];
    expect(EditPlan.safeParse(empty).success).toBe(false);
  });

  it("rejects an unknown video type", () => {
    const p = { ...base(), type: "vlog" };
    expect(EditPlan.safeParse(p).success).toBe(false);
  });
});
