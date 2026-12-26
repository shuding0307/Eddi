import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { MAX_REFERENCES, prepareReferences } from "../src/references.js";

const exec = promisify(execFile);

describe.skipIf(process.platform !== "darwin")("prepareReferences", () => {
  const dir = mkdtempSync(join(tmpdir(), "eddi-ref-"));

  it("큰 이미지를 긴 변 1024px 이하 JPEG 로 줄여 base64 로 낸다", async () => {
    const big = join(dir, "big.png");
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1800x3200", "-frames:v", "1", big]);
    const [ref] = await prepareReferences([big]);
    expect(ref!.mimeType).toBe("image/jpeg");
    const buf = Buffer.from(ref!.data, "base64");
    expect(buf.subarray(0, 2).toString("hex")).toBe("ffd8"); // JPEG 시그니처
    const jpg = join(dir, "out.jpg");
    writeFileSync(jpg, buf);
    const { stdout } = await exec("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", jpg]);
    const [w, h] = stdout.trim().split(",").map(Number);
    expect(Math.max(w!, h!)).toBeLessThanOrEqual(1024);
    expect(h! / w!).toBeCloseTo(3200 / 1800, 1); // 비율 유지
  }, 30_000);

  it("읽을 수 없는 파일이면 어떤 파일인지 알려 주는 오류, 장수 초과도 거절", async () => {
    const bad = join(dir, "bad.png");
    writeFileSync(bad, "not an image");
    await expect(prepareReferences([bad])).rejects.toThrow(/참고 이미지를 읽지 못했어요.*bad\.png/);
    await expect(prepareReferences(Array(MAX_REFERENCES + 1).fill(bad))).rejects.toThrow(/장까지/);
    expect(await prepareReferences([])).toEqual([]);
  }, 30_000);
});
