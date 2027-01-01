import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CAPTION_Y, overlayY } from "../src/compose.js";
import { MockReviser, type ReviseOp, annotatedFrame, applyOps, elementsAt, revisePlan } from "../src/revise.js";
import { EditPlan } from "../src/schema.js";

const plan = EditPlan.parse({
  version: 1,
  type: "talking-head",
  description: "",
  clips: [{ id: "clip1", path: "a.mp4", duration: 20, width: 1080, height: 1920 }],
  timeline: [
    { clipId: "clip1", start: 0, end: 4 },
    { clipId: "clip1", start: 6, end: 10 },
    { clipId: "clip1", start: 12, end: 16 },
  ],
  captions: [
    { start: 0.5, end: 2, text: "첫 자막" },
    { start: 4.5, end: 6, text: "둘째 자막" },
    { start: 9, end: 11, text: "셋째 자막" },
  ],
  template: { id: "basic", subtitleStyle: "clean", hookText: "훅" },
});

const op = (name: ReviseOp["op"], index = -1, value = 0, text = ""): ReviseOp => ({ note: 1, op: name, index, value, text });

describe("applyOps", () => {
  it("요청한 것만 바꾼다", () => {
    const next = applyOps(plan, [op("set_caption_text", 1, 0, "고친 자막"), op("set_caption_scale", -1, 1.3)]);
    expect(next.captions.map((c) => c.text)).toEqual(["첫 자막", "고친 자막", "셋째 자막"]);
    expect(next.template.captionScale).toBe(1.3);
    expect(next.timeline).toEqual(plan.timeline);
  });

  it("구간을 지우면 뒤 자막이 당겨지고 사람이 고친 문구는 남는다", () => {
    const next = applyOps(plan, [op("set_caption_text", 2, 0, "손본 셋째"), op("delete_segment", 1)]);
    expect(next.timeline).toHaveLength(2);
    expect(next.captions).toEqual([
      { start: 0.5, end: 2, text: "첫 자막" },
      { start: 5, end: 7, text: "손본 셋째" },
    ]);
  });

  it("배속하면 자막 시각도 같이 줄어든다", () => {
    const next = applyOps(plan, [op("set_segment_speed", 0, 2)]);
    expect(next.captions[0]).toMatchObject({ start: 0.25, end: 1 });
    expect(next.captions[1]).toMatchObject({ start: 2.5, end: 4 });
  });

  it("없는 번호와 전부 지우기는 거절한다", () => {
    expect(() => applyOps(plan, [op("delete_caption", 9)])).toThrow();
    expect(() => applyOps(plan, [0, 1, 2].map((i) => op("delete_segment", i)))).toThrow();
  });
});

describe("revisePlan with MockReviser", () => {
  const revise = (text: string, time: number, y?: number) =>
    revisePlan(new MockReviser(), {
      plan,
      notes: [{ time, text, ...(y === undefined ? {} : { circle: { x: 0.5, y, r: 0.1 } }) }],
      frames: [""],
    });

  it("동그라미에 가까운 글자를 고친다", async () => {
    const hook = elementsAt(plan, 1).find((e) => e.kind === "hook")!;
    const onHook = await revise("키워 줘", 1, hook.y);
    expect(onHook.plan.template.hookScale).toBeGreaterThan(1);
    expect(onHook.plan.template.captionScale).toBeUndefined();

    const onCaption = await revise("조금 아래로", 1, 0.77);
    expect(onCaption.plan.template.captionOffsetY).toBe(80);
    expect(onCaption.results[0]).toMatchObject({ applied: true });
  });

  it("못 알아듣는 요청은 바꾸지 않고 알린다", async () => {
    const r = await revise("배경음 깔아 줘", 1);
    expect(r.changed).toBe(false);
    expect(r.results[0]!.applied).toBe(false);
  });

  it("적용할 수 없는 답은 오류를 알려 다시 시킨다", async () => {
    const feedback: (string[] | undefined)[] = [];
    const r = await revisePlan(
      {
        async revise(input) {
          feedback.push(input.feedback);
          const ops = [op("delete_caption", input.feedback ? 0 : 9)];
          return { results: [{ note: 1, applied: true, message: "지웠어요" }], ops };
        },
      },
      { plan, notes: [{ time: 1, text: "지워" }], frames: [""] },
    );
    expect(r.plan.captions).toHaveLength(2);
    expect(feedback[1]?.[0]).toContain("자막 9");
  });
});

describe("overlayY", () => {
  it("많이 옮겨 달라고 해도 세이프존 안에 남긴다", () => {
    expect(overlayY(CAPTION_Y.bottom, 600)).toBe(1125);
    expect(overlayY(CAPTION_Y.top, -600)).toBe(175);
    expect(overlayY(CAPTION_Y.bottom, 80)).toBe(1120);
  });
});

describe("annotatedFrame", () => {
  it("그 시각의 화면에 동그라미를 그린 JPEG 를 만든다", async () => {
    const video = join(mkdtempSync(join(tmpdir(), "eddi-rev-")), "v.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=black:s=1080x1920:d=1", "-pix_fmt", "yuv420p", video]);
    const note = { time: 0.5, text: "x" };
    const plain = await annotatedFrame(video, note);
    const marked = await annotatedFrame(video, { ...note, circle: { x: 0.5, y: 0.5, r: 0.2 } });
    expect(Buffer.from(marked, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(marked).not.toBe(plain);
    expect(readFileSync(video).length).toBeGreaterThan(0);
  });
});
