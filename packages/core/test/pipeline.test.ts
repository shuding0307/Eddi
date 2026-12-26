import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { buildOverlays } from "../src/compose.js";
import { applyReview, planStage, readPlan, renderStage, runPipeline, stagePaths } from "../src/pipeline.js";
import { EditPlan } from "../src/schema.js";
import { makeFixtures } from "../scripts/make-fixtures.js";

const exec = promisify(execFile);

describe.skipIf(process.platform !== "darwin")("runPipeline (mock providers)", () => {
  let dir: string;
  let files: string[];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "eddi-pipe-"));
    files = makeFixtures(join(dir, "src"));
  }, 60_000);

  it("turns several clips into one 9:16 mp4 and writes the plan", async () => {
    const steps: string[] = [];
    const out = join(dir, "result", "final.mp4");
    const result = await runPipeline({
      type: "product-demo",
      description: "보조배터리 리뷰",
      clipPaths: files,
      outPath: out,
      onStep: (s) => steps.push(s),
    });

    expect(steps).toEqual(["analyze", "plan", "edit"]);
    expect(existsSync(out)).toBe(true);
    expect(result.planSource).toBe("planner");
    expect(EditPlan.safeParse(JSON.parse(readFileSync(result.planPath, "utf8"))).success).toBe(true);

    const { stdout } = await exec("ffprobe", [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=width,height", "-of", "csv=p=0", out,
    ]);
    expect(stdout.trim()).toBe("1080,1920");
  }, 120_000);

  it("calls compose after edit when provided", async () => {
    const out = join(dir, "composed", "final.mp4");
    const calls: string[] = [];
    await runPipeline({
      type: "talking-head",
      description: "",
      clipPaths: [files[0]!],
      outPath: out,
      compose: async (_plan, base, final) => {
        calls.push(base, final);
      },
    });
    expect(calls[0]).toMatch(/final\.base\.mp4$/);
    expect(calls[1]).toBe(out);
  }, 120_000);

  it("applies user template values over the plan defaults", async () => {
    const out = join(dir, "templated", "final.mp4");
    const result = await runPipeline({
      type: "product-demo",
      description: "",
      clipPaths: [files[0]!],
      outPath: out,
      template: { productName: "스마트 보조배터리", subtitleStyle: "box" },
    });
    expect(result.plan.template.productName).toBe("스마트 보조배터리");
    expect(result.plan.template.subtitleStyle).toBe("box");
    const saved = EditPlan.parse(JSON.parse(readFileSync(result.planPath, "utf8")));
    expect(saved.template.productName).toBe("스마트 보조배터리");
  }, 120_000);

  it("rejects an empty clip list", async () => {
    await expect(
      runPipeline({ type: "talking-head", description: "", clipPaths: [], outPath: join(dir, "x.mp4") }),
    ).rejects.toThrow(/at least one clip/);
  });

  it("계획 단계에서 멈추고, 저장된 계획으로 나중에 렌더한다", async () => {
    const out = join(dir, "staged", "final.mp4");
    const steps: string[] = [];
    const planned = await planStage({
      type: "talking-head",
      description: "",
      clipPaths: [files[0]!],
      outPath: out,
      onStep: (s) => steps.push(s),
    });
    expect(steps).toEqual(["analyze", "plan"]);
    expect(existsSync(out)).toBe(false);
    const paths = stagePaths(out);
    expect(existsSync(paths.plan)).toBe(true);
    expect(JSON.parse(readFileSync(paths.review, "utf8"))).toEqual({ groups: [], choices: {} });

    // 반복 테이크가 없는 계획에 검토 결과(빈 선택)를 반영해도 그대로다.
    await applyReview(out, {});
    expect((await readPlan(out)).timeline).toEqual(planned.plan.timeline);

    await renderStage(await readPlan(out), out, { onStep: (s) => steps.push(s) });
    expect(steps).toEqual(["analyze", "plan", "edit"]);
    expect(existsSync(out)).toBe(true);
  }, 120_000);

  it("자막 위치가 오버레이 y 에 반영된다", async () => {
    const out = join(dir, "pos", "final.mp4");
    const { plan } = await planStage({
      type: "talking-head",
      description: "",
      clipPaths: [files[0]!],
      outPath: out,
    });
    const withCaption = EditPlan.parse({
      ...plan,
      captions: [{ start: 0, end: 1, text: "자막" }],
    });
    const y = async (captionPosition?: "top" | "middle" | "bottom") =>
      (
        await buildOverlays(
          EditPlan.parse({ ...withCaption, template: { ...withCaption.template, captionPosition } }),
          { workDir: join(dir, "pos", `ov-${captionPosition ?? "default"}`) },
        )
      )[0]!.y;
    expect(await y()).toBe(1260);
    expect(await y("top")).toBe(300);
    expect(await y("middle")).toBe(600);
  }, 120_000);

  it("AI 계획이 실패해 규칙 기반으로 되돌아가면 추가 요청이 반영되지 않았다고 알려 준다", async () => {
    const infos: string[] = [];
    const asked: (string | undefined)[] = [];
    const out = join(dir, "instr", "final.mp4");
    const result = await planStage({
      type: "talking-head",
      description: "",
      clipPaths: [files[0]!],
      outPath: out,
      instructions: "후킹 문구는 '충전 끝판왕'으로",
      planner: {
        plan: async (input) => {
          asked.push(input.instructions);
          throw new Error("모델 오류");
        },
      },
      onInfo: (m) => infos.push(m),
    });
    expect(result.planSource).toBe("fallback");
    expect(asked[0]).toBe("후킹 문구는 '충전 끝판왕'으로");
    expect(infos.some((m) => m.includes("추가 요청"))).toBe(true);
  }, 120_000);

  it("사용자가 정한 후킹 문구는 AI 가 만든 문구보다 우선한다", async () => {
    const out = join(dir, "hook", "final.mp4");
    const { plan } = await planStage({
      type: "talking-head",
      description: "",
      clipPaths: [files[0]!],
      outPath: out,
      template: { hookText: "이거 모르면 손해" },
    });
    expect(plan.template.hookText).toBe("이거 모르면 손해");
    expect((await readPlan(out)).template.hookText).toBe("이거 모르면 손해");
  }, 120_000);

  it("말이 거의 없는 클립은 화면 설명을 받고, 반응형은 말이 있어도 받는다", async () => {
    const { needsFrames } = await import("../src/pipeline.js");
    const t = (n: number) => ({
      clipId: "c",
      language: "ko",
      text: "",
      words: Array.from({ length: n }, (_, i) => ({ text: "말", start: i, end: i + 0.5 })),
    });
    // 소리 없는 클립에 whisper 가 지어낸 한 마디("부탁드려요")는 말로 치지 않는다.
    expect(needsFrames("talking-head", t(1))).toBe(true);
    expect(needsFrames("talking-head", undefined)).toBe(true);
    expect(needsFrames("talking-head", t(12))).toBe(false);
    expect(needsFrames("product-demo", t(12))).toBe(false);
    expect(needsFrames("reaction", t(12))).toBe(true);
  });
});
