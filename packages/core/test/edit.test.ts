import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import { detectSilence, probeClip } from "../src/analyze.js";
import { buildEditArgs, runEdit } from "../src/edit.js";
import { fallbackPlan } from "../src/fallback.js";
import { MAX_DURATION_SEC, timelineDuration } from "../src/schema.js";
import { makeFixtures } from "../scripts/make-fixtures.js";

const exec = promisify(execFile);

describe("buildEditArgs", () => {
  const plan = {
    version: 1 as const,
    type: "product-demo" as const,
    description: "",
    clips: [
      { id: "a", path: "/x/a.mp4", duration: 10, width: 1920, height: 1080, rotation: 0, hasAudio: true },
      { id: "b", path: "/x/b.mp4", duration: 10, width: 1080, height: 1920, rotation: 0, hasAudio: false },
    ],
    timeline: [
      { clipId: "a", start: 1, end: 4 },
      { clipId: "b", start: 0, end: 2.5 },
    ],
    captions: [],
    template: { id: "t", subtitleStyle: "clean" as const },
  };

  it("opens one input per segment and concats them", () => {
    const args = buildEditArgs(plan, "out.mp4");
    expect(args.filter((a) => a === "-i")).toHaveLength(2);
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("concat=n=2:v=1:a=1");
    expect(graph).toContain("trim=start=1.000:end=4.000");
    expect(graph).toContain("crop=1080:1920");
    expect(graph).toContain("loudnorm=I=-14");
    expect(args.at(-1)).toBe("out.mp4");
  });

  it("fills silent audio for clips without an audio stream", () => {
    const graph = buildEditArgs(plan, "out.mp4").join(" ");
    expect(graph).toContain("anullsrc=r=44100:cl=stereo,atrim=duration=2.500");
  });

  it("throws on an unknown clip", () => {
    const bad = { ...plan, timeline: [{ clipId: "zzz", start: 0, end: 1 }] };
    expect(() => buildEditArgs(bad, "out.mp4")).toThrow(/unknown clipId/);
  });
});

async function probeOutput(path: string) {
  const { stdout } = await exec("ffprobe", [
    "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path,
  ]);
  const info = JSON.parse(stdout) as {
    streams: { codec_type: string; width?: number; height?: number }[];
    format: { duration: string };
  };
  return {
    video: info.streams.find((s) => s.codec_type === "video"),
    hasAudio: info.streams.some((s) => s.codec_type === "audio"),
    duration: Number(info.format.duration),
  };
}

async function integratedLoudness(path: string): Promise<number> {
  const { stderr } = await exec("ffmpeg", ["-hide_banner", "-nostats", "-i", path, "-af", "ebur128", "-f", "null", "-"], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const matches = [...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)];
  return Number(matches.at(-1)![1]);
}

describe.skipIf(process.platform !== "darwin")("runEdit with generated clips", () => {
  let dir: string;
  let outPath: string;
  let expectedDuration: number;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "eddi-edit-"));
    const files = makeFixtures(dir);
    const analyses = [];
    for (const f of files) {
      const clip = await probeClip(f);
      analyses.push({ clip, silence: await detectSilence(clip) });
    }
    const plan = fallbackPlan({
      type: "product-demo",
      description: "보조배터리 리뷰",
      analyses,
      maxDuration: MAX_DURATION_SEC,
    });
    expectedDuration = timelineDuration(plan.timeline);
    outPath = join(dir, "out.mp4");
    await runEdit(plan, outPath);
  }, 120_000);

  it("outputs a 1080x1920 clip with audio", async () => {
    const out = await probeOutput(outPath);
    expect(out.video?.width).toBe(1080);
    expect(out.video?.height).toBe(1920);
    expect(out.hasAudio).toBe(true);
  });

  it("matches the planned duration", async () => {
    const out = await probeOutput(outPath);
    expect(Math.abs(out.duration - expectedDuration)).toBeLessThan(0.3);
    expect(out.duration).toBeLessThanOrEqual(MAX_DURATION_SEC);
  });

  it("is normalized near -14 LUFS", async () => {
    const lufs = await integratedLoudness(outPath);
    expect(lufs).toBeGreaterThan(-17);
    expect(lufs).toBeLessThan(-11);
  });
});

