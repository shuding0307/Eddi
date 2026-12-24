import { buildFramePrompt, extractFrames } from "../claude/frames.js";
import type { FrameDescriber, FrameDescription } from "../providers.js";
import type { Clip } from "../schema.js";
import { type GeminiOptions, callGemini } from "./client.js";

export class GeminiFrameDescriber implements FrameDescriber {
  constructor(
    private readonly opts: GeminiOptions,
    private readonly getFrames: (clip: Clip) => Promise<Buffer[]> = extractFrames,
  ) {}

  async describe(clip: Clip, hint?: string): Promise<FrameDescription> {
    const frames = await this.getFrames(clip);
    if (frames.length === 0) throw new Error(`no frames extracted: ${clip.path}`);

    const text = await callGemini(this.opts, "frames", {
      contents: [
        {
          role: "user",
          parts: [
            ...frames.map((f) => ({ inlineData: { mimeType: "image/jpeg", data: f.toString("base64") } })),
            { text: buildFramePrompt(clip, frames.length, hint) },
          ],
        },
      ],
      config: { maxOutputTokens: 4096 },
    });
    return { clipId: clip.id, summary: text.trim() };
  }
}
