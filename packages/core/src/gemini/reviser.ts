import { type ReviserInput, type ReviserProvider, ReviserOutput, buildReviserPrompt, buildReviserSystemPrompt, reviserJsonSchema } from "../revise.js";
import { type GeminiOptions, callGemini } from "./client.js";

export class GeminiReviser implements ReviserProvider {
  constructor(private readonly opts: GeminiOptions) {}

  async revise(input: ReviserInput): Promise<ReviserOutput> {
    const text = await callGemini(this.opts, "revise", {
      contents: [
        {
          role: "user",
          parts: [
            ...input.frames.filter(Boolean).map((data) => ({ inlineData: { mimeType: "image/jpeg", data } })),
            { text: buildReviserPrompt(input) },
          ],
        },
      ],
      config: {
        systemInstruction: buildReviserSystemPrompt(),
        maxOutputTokens: 16000,
        responseMimeType: "application/json",
        responseJsonSchema: reviserJsonSchema(),
      },
    });
    return ReviserOutput.parse(JSON.parse(text));
  }
}
