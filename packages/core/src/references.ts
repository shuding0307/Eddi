import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ReferenceImage } from "./providers.js";

const run = promisify(execFile);

/** AI 에 보내는 참고 이미지의 긴 변 상한(px). 토큰·전송량을 줄이려고 줄인다. */
const MAX_SIDE = 1024;
export const MAX_REFERENCES = 4;

/** 이미지 파일을 긴 변 1024px 이하 JPEG 로 줄여 base64 로 만든다. 읽을 수 없는 파일이면 오류. */
export async function prepareReferences(paths: string[]): Promise<ReferenceImage[]> {
  if (paths.length > MAX_REFERENCES) throw new Error(`참고 이미지는 ${MAX_REFERENCES}장까지 쓸 수 있어요`);
  const out: ReferenceImage[] = [];
  for (const path of paths) {
    try {
      const { stdout } = await run(
        "ffmpeg",
        [
          "-v", "error", "-i", path, "-frames:v", "1",
          "-vf", `scale='min(${MAX_SIDE},iw)':'min(${MAX_SIDE},ih)':force_original_aspect_ratio=decrease`,
          "-q:v", "4", "-f", "mjpeg", "pipe:1",
        ],
        { encoding: "buffer", maxBuffer: 32 * 1024 * 1024 },
      );
      if (stdout.length === 0) throw new Error("빈 이미지");
      out.push({ mimeType: "image/jpeg", data: stdout.toString("base64") });
    } catch (err) {
      throw new Error(`참고 이미지를 읽지 못했어요: ${path} (${err instanceof Error ? err.message.split("\n")[0] : err})`);
    }
  }
  return out;
}
