import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { runPipeline } from "../src/pipeline.js";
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
});
