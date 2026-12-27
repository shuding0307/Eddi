import type { PlannerInput, PlannerProvider } from "../providers.js";
import {
  PlannerOutput,
  assemblePlan,
  buildSystemPrompt,
  buildUserPrompt,
  plannerImages,
  plannerJsonSchema,
} from "../claude/planner.js";
import { type GeminiOptions, callGemini } from "./client.js";

/** Claude 와 같은 프롬프트·출력 스키마를 쓰고, 자막 타이밍은 코드가 STT 단어 시각에서 만든다. */
export class GeminiPlanner implements PlannerProvider {
  constructor(private readonly opts: GeminiOptions) {}

  async plan(input: PlannerInput): Promise<unknown> {
    const text = await callGemini(this.opts, "plan", {
      contents: [
        {
          role: "user",
          parts: [
            ...plannerImages(input).map((r) => ({ inlineData: { mimeType: r.mimeType, data: r.data } })),
            { text: buildUserPrompt(input) },
          ],
        },
      ],
      config: {
        systemInstruction: buildSystemPrompt(input.type, input.allowSpeedUp),
        maxOutputTokens: 16000,
        responseMimeType: "application/json",
        responseJsonSchema: plannerJsonSchema(),
      },
    });
    return assemblePlan(input, PlannerOutput.parse(JSON.parse(text)));
  }
}
