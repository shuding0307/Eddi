import { z } from "zod";
import { extractFrames } from "../claude/frames.js";
import type { Orientation, OrientationDetector } from "../providers.js";
import type { Clip, Turn } from "../schema.js";
import { type GeminiOptions, callGemini } from "./client.js";

const FRAMES = 3;

const Answer = z.object({
  /** 화면을 똑바로 세우려면 시계 방향으로 돌려야 하는 각도 */
  rotateClockwise: z.enum(["0", "90", "180", "270"]),
  reason: z.string(),
});

export function orientationPrompt(): string {
  return [
    "이 이미지들은 영상 클립 하나에서 시간 순서대로 뽑은 프레임이다.",
    "화면 속 글자, 사람, 사물이 똑바로 서 있는지 본다. 휴대폰을 옆으로 들고 찍어 화면 내용이 옆으로 누워 있거나 거꾸로 뒤집혀 있을 수 있다.",
    "화면을 똑바로 세우려면 시계 방향으로 몇 도 돌려야 하는지 rotateClockwise 에 0, 90, 180, 270 중 하나로 답한다.",
    "- 이미 똑바로 서 있으면 0. 판단 근거가 없거나 확신이 없으면 0.",
    "- 글자의 윗부분이 화면 왼쪽을 향해 누워 있으면 90, 오른쪽을 향해 누워 있으면 270, 거꾸로면 180.",
    "reason 에 판단 근거를 한 문장으로 적는다.",
  ].join("\n");
}

/** 프레임 몇 장을 보여 주고 화면이 옆으로 누웠는지 묻는다. 메타데이터에 회전 정보가 없는 영상용. */
export class GeminiOrientationDetector implements OrientationDetector {
  constructor(
    private readonly opts: GeminiOptions,
    private readonly getFrames: (clip: Clip, count: number) => Promise<Buffer[]> = extractFrames,
  ) {}

  async detect(clip: Clip): Promise<Orientation> {
    const frames = await this.getFrames(clip, FRAMES);
    if (frames.length === 0) throw new Error(`no frames extracted: ${clip.path}`);

    const text = await callGemini(this.opts, "orientation", {
      contents: [
        {
          role: "user",
          parts: [
            ...frames.map((f) => ({ inlineData: { mimeType: "image/jpeg", data: f.toString("base64") } })),
            { text: orientationPrompt() },
          ],
        },
      ],
      config: {
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseJsonSchema: z.toJSONSchema(Answer, { target: "draft-7" }),
      },
    });
    const answer = Answer.parse(JSON.parse(text));
    return { clipId: clip.id, turn: Number(answer.rotateClockwise) as Turn, reason: answer.reason };
  }
}
