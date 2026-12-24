import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { detectSilence, invertRanges, normalizeRotation, parseSilence, probeClip } from "../src/analyze.js";
import { makeFixtures } from "../scripts/make-fixtures.js";

describe("parseSilence", () => {
  it("pairs start/end lines", () => {
    const log = [
      "[silencedetect @ 0x1] silence_start: 0",
      "[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5",
      "[silencedetect @ 0x1] silence_start: 5.25",
      "[silencedetect @ 0x1] silence_end: 7.75 | silence_duration: 2.5",
    ].join("\n");
    expect(parseSilence(log, 10)).toEqual([
      { start: 0, end: 1.5 },
      { start: 5.25, end: 7.75 },
    ]);
  });

  it("closes a trailing silence at the clip end", () => {
    expect(parseSilence("silence_start: 8.5", 10)).toEqual([{ start: 8.5, end: 10 }]);
  });

  it("clamps a slightly negative start to zero", () => {
    const log = "silence_start: -0.02\nsilence_end: 1 | silence_duration: 1";
    expect(parseSilence(log, 5)).toEqual([{ start: 0, end: 1 }]);
  });
});

describe("invertRanges", () => {
  it("returns the spoken parts between silences", () => {
    expect(
      invertRanges(
        [
          { start: 0, end: 1.5 },
          { start: 5, end: 7 },
        ],
        10,
      ),
    ).toEqual([
      { start: 1.5, end: 5 },
      { start: 7, end: 10 },
    ]);
  });

  it("returns nothing for a fully silent clip", () => {
    expect(invertRanges([{ start: 0, end: 6 }], 6)).toEqual([]);
  });
});

describe("normalizeRotation", () => {
  it("maps ffprobe displaymatrix values to 0..359", () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(90)).toBe(90);
    expect(normalizeRotation(0)).toBe(0);
  });
});

const canMakeFixtures = process.platform === "darwin";

describe.skipIf(!canMakeFixtures)("analyze with generated clips", () => {
  let dir: string;
  let files: string[];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "eddi-fixtures-"));
    files = makeFixtures(dir);
  }, 60_000);

  it("probes size, duration and audio", async () => {
    const clip = await probeClip(files[0]!);
    expect(clip.id).toBe("talk-landscape");
    expect(clip.width).toBe(1920);
    expect(clip.height).toBe(1080);
    expect(clip.hasAudio).toBe(true);
    expect(clip.duration).toBeGreaterThan(5);
  });

  it("swaps width/height for a clip stored rotated", async () => {
    const rotated = join(dir, "rotated.mp4");
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-display_rotation:v:0", "90", "-i", files[0]!,
      "-c", "copy", rotated,
    ]);
    const clip = await probeClip(rotated);
    expect(clip.rotation).toBe(270);
    expect(clip.width).toBe(1080);
    expect(clip.height).toBe(1920);
  });

  it("finds the long pauses in a talking clip", async () => {
    const clip = await probeClip(files[0]!);
    const silence = await detectSilence(clip);
    expect(silence.length).toBeGreaterThanOrEqual(3);
    expect(silence[0]!.start).toBeLessThan(0.1);
    expect(silence[0]!.end).toBeGreaterThan(1.2);
  });

  it("treats a silent clip as silent end to end", async () => {
    const clip = await probeClip(files[2]!);
    const silence = await detectSilence(clip);
    expect(silence).toHaveLength(1);
    expect(silence[0]!.end).toBeGreaterThan(clip.duration - 0.2);
  });
});
