import { type ReviserInput, type ReviserProvider, ReviserOutput, buildReviserPrompt, buildReviserSystemPrompt, reviserJsonSchema } from "../revise.js";
import { type ClaudeOptions, callClaude, textOf } from "./client.js";

export class ClaudeReviser implements ReviserProvider {
  constructor(private readonly opts: ClaudeOptions) {}

  async revise(input: ReviserInput): Promise<ReviserOutput> {
    const response = await callClaude(this.opts, "revise", {
      max_tokens: 16000,
      system: buildReviserSystemPrompt(),
      messages: [
        {
          role: "user",
          content: [
            ...input.frames.filter(Boolean).map((data) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: "image/jpeg" as const, data },
            })),
            { type: "text" as const, text: buildReviserPrompt(input) },
          ],
        },
      ],
      output_config: { effort: "medium", format: { type: "json_schema", schema: reviserJsonSchema() } },
    });
    return ReviserOutput.parse(JSON.parse(textOf(response)));
  }
}
