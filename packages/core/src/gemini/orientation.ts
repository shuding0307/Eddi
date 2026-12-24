import { z } from "zod";
import { extractFrames } from "../claude/frames.js";
import type { Orientation, OrientationDetector } from "../providers.js";
import type { Clip, Turn } from "../schema.js";
import { type GeminiOptions, type GeminiPart, callGemini } from "./client.js";

const FRAMES = 2;
export const TURNS: Turn[] = [0, 90, 180, 270];

const Answer = z.object({
  /** 똑바로 서 있는 후보 번호 (1~4) */
  upright: z.number().int().min(1).max(4),
  reason: z.string(),
});

export function orientationPrompt(): string {
  return [
    "같은 영상의 프레임 몇 장을 각각 4가지 방향으로 돌린 후보 이미지가 주어진다.",
    "각 프레임마다 후보 1~4가 순서대로 나온다. 후보 1은 원본 그대로이고, 2는 시계 방향 90도, 3은 180도, 4는 270도 돌린 것이다.",
    "사람이 봤을 때 글자, 사람, 사물이 똑바로 서 있는 후보의 번호 하나를 upright 에 답한다. 모든 프레임에서 같은 번호여야 한다.",
    "- 글자가 있으면 글자가 왼쪽에서 오른쪽으로 바르게 읽히는 후보를 고른다.",
    "- 원본이 이미 똑바로 서 있으면 1.",
    "reason 에 판단 근거를 한 문장으로 적는다.",
  ].join("\n");
}

/**
 * 메타데이터에 회전 정보가 없지만 화면이 옆으로 누운 영상을 찾는다.
 * "몇 도 돌려야 하나"를 추론시키면 90/270 이 자주 뒤바뀌어서, 4방향 후보를 보여 주고 똑바른 것을 고르게 한다.
 */
export class GeminiOrientationDetector implements OrientationDetector {
  constructor(
    private readonly opts: GeminiOptions,
    private readonly getFrames: (clip: Clip, count: number) => Promise<Buffer[]> = extractFrames,
  ) {}

  async detect(clip: Clip): Promise<Orientation> {
    // 후보마다 같은 시점의 프레임을 같은 방식으로 뽑아 돌린다.
    const byTurn = await Promise.all(TURNS.map((turn) => this.getFrames({ ...clip, turn }, FRAMES)));
    const count = Math.min(...byTurn.map((f) => f.length));
    if (count === 0) throw new Error(`no frames extracted: ${clip.path}`);

    const parts: GeminiPart[] = [];
    for (let f = 0; f < count; f++) {
      parts.push({ text: `프레임 ${f + 1}` });
      TURNS.forEach((_, t) => {
        parts.push({ text: `후보 ${t + 1}` });
        parts.push({ inlineData: { mimeType: "image/jpeg", data: byTurn[t]![f]!.toString("base64") } });
      });
    }
    parts.push({ text: orientationPrompt() });

    const text = await callGemini(this.opts, "orientation", {
      contents: [{ role: "user", parts }],
      config: {
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseJsonSchema: z.toJSONSchema(Answer, { target: "draft-7" }),
      },
    });
    const answer = Answer.parse(JSON.parse(text));
    return { clipId: clip.id, turn: TURNS[answer.upright - 1]!, reason: answer.reason };
  }
}
