import { z } from "zod";

export const MAX_DURATION_SEC = 60;

export const VideoType = z.enum(["talking-head", "reaction", "product-demo"]);
export type VideoType = z.infer<typeof VideoType>;

export const SubtitleStyle = z.enum(["clean", "bold-highlight", "box"]);
export type SubtitleStyle = z.infer<typeof SubtitleStyle>;

const seconds = z.number().finite().nonnegative();

export const Clip = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  duration: z.number().finite().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  rotation: z.number().int().default(0),
  hasAudio: z.boolean().default(true),
});
export type Clip = z.infer<typeof Clip>;

export const TimelineSegment = z
  .object({
    clipId: z.string().min(1),
    start: seconds,
    end: seconds,
  })
  .refine((s) => s.end > s.start, { message: "end must be greater than start" });
export type TimelineSegment = z.infer<typeof TimelineSegment>;

export const Caption = z
  .object({
    start: seconds,
    end: seconds,
    text: z.string().min(1),
    emphasis: z.array(z.string()).optional(),
  })
  .refine((c) => c.end > c.start, { message: "end must be greater than start" });
export type Caption = z.infer<typeof Caption>;

export const Template = z.object({
  id: z.string().min(1),
  subtitleStyle: SubtitleStyle,
  productName: z.string().optional(),
  cta: z.string().optional(),
  logo: z.string().optional(),
  bgm: z.string().optional(),
});
export type Template = z.infer<typeof Template>;

export const EditPlan = z
  .object({
    version: z.literal(1),
    type: VideoType,
    description: z.string(),
    clips: z.array(Clip).min(1),
    timeline: z.array(TimelineSegment).min(1),
    captions: z.array(Caption),
    template: Template,
  })
  .superRefine((plan, ctx) => {
    const clips = new Map(plan.clips.map((c) => [c.id, c]));
    if (clips.size !== plan.clips.length) {
      ctx.addIssue({ code: "custom", message: "clip ids must be unique", path: ["clips"] });
    }

    let total = 0;
    plan.timeline.forEach((seg, i) => {
      const clip = clips.get(seg.clipId);
      if (!clip) {
        ctx.addIssue({
          code: "custom",
          message: `unknown clipId: ${seg.clipId}`,
          path: ["timeline", i, "clipId"],
        });
        return;
      }
      if (seg.end > clip.duration + 1e-6) {
        ctx.addIssue({
          code: "custom",
          message: `segment end ${seg.end} exceeds clip duration ${clip.duration}`,
          path: ["timeline", i, "end"],
        });
      }
      total += seg.end - seg.start;
    });

    if (total > MAX_DURATION_SEC + 1e-6) {
      ctx.addIssue({
        code: "custom",
        message: `total duration ${total.toFixed(2)}s exceeds ${MAX_DURATION_SEC}s`,
        path: ["timeline"],
      });
    }

    let prevEnd = 0;
    plan.captions.forEach((cap, i) => {
      if (cap.start < prevEnd - 1e-6) {
        ctx.addIssue({
          code: "custom",
          message: "captions must be ordered and not overlap",
          path: ["captions", i, "start"],
        });
      }
      if (cap.end > total + 1e-6) {
        ctx.addIssue({
          code: "custom",
          message: `caption end ${cap.end} exceeds timeline duration ${total.toFixed(2)}`,
          path: ["captions", i, "end"],
        });
      }
      prevEnd = cap.end;
    });
  });
export type EditPlan = z.infer<typeof EditPlan>;

export function timelineDuration(timeline: TimelineSegment[]): number {
  return timeline.reduce((sum, seg) => sum + (seg.end - seg.start), 0);
}
