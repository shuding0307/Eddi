import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { turnFilter } from "../orient.js";
import type { FrameDescriber, FrameDescription } from "../providers.js";
import type { Clip } from "../schema.js";
import { type ClaudeOptions, callClaude, textOf } from "./client.js";

const run = promisify(execFile);

export const FRAME_COUNT = 4;
const FRAME_WIDTH = 512;

/** 클립을 시간 순으로 균등하게 나눠 가운데 시점의 프레임을 JPEG 로 뽑는다. */
export async function extractFrames(clip: Clip, count = FRAME_COUNT): Promise<Buffer[]> {
  const frames: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const t = (clip.duration * (i + 0.5)) / count;
    const { stdout } = await run(
      "ffmpeg",
      [
        "-v", "error",
        "-ss", t.toFixed(3),
        "-i", clip.path,
        "-frames:v", "1",
        "-vf", [turnFilter(clip.turn), `scale=${FRAME_WIDTH}:-2`].filter(Boolean).join(","),
        "-f", "image2pipe", "-vcodec", "mjpeg", "-",
      ],
      { encoding: "buffer", maxBuffer: 8 * 1024 * 1024 },
    );
    if (stdout.length > 0) frames.push(stdout);
  }
  return frames;
}

export function buildFramePrompt(clip: Clip, frameCount: number, hint?: string): string {
  return [
    `이 이미지 ${frameCount}장은 영상 클립 하나(길이 ${clip.duration.toFixed(1)}초)에서 시간 순서대로 뽑은 프레임이다.`,
    hint ? `크리에이터가 적은 영상 설명: ${hint}` : "영상 설명은 없다.",
    "편집자가 이 클립을 어디에 쓸지 판단할 수 있도록, 보이는 장면·제품·동작·분위기를 한국어 2~3문장으로 요약해라. 보이지 않는 것은 추측하지 않는다.",
  ].join("\n");
}

export class ClaudeFrameDescriber implements FrameDescriber {
  constructor(
    private readonly opts: ClaudeOptions,
    private readonly getFrames: (clip: Clip) => Promise<Buffer[]> = extractFrames,
  ) {}

  async describe(clip: Clip, hint?: string): Promise<FrameDescription> {
    const frames = await this.getFrames(clip);
    if (frames.length === 0) throw new Error(`no frames extracted: ${clip.path}`);

    const response = await callClaude(this.opts, "frames", {
      max_tokens: 1024,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: [
            ...frames.map((f) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: "image/jpeg" as const, data: f.toString("base64") },
            })),
            { type: "text" as const, text: buildFramePrompt(clip, frames.length, hint) },
          ],
        },
      ],
    });
    return { clipId: clip.id, summary: textOf(response).trim() };
  }
}
