import { z } from "zod";

export const MAX_DURATION_SEC = 60;

export const VideoType = z.enum(["talking-head", "reaction", "product-demo"]);
export type VideoType = z.infer<typeof VideoType>;

export const SubtitleStyle = z.enum(["clean", "bold-highlight", "box"]);
export type SubtitleStyle = z.infer<typeof SubtitleStyle>;

const seconds = z.number().finite().nonnegative();

/** 화면 내용을 똑바로 세우려고 시계 방향으로 더 돌릴 각도. 메타데이터 회전(`rotation`)과 별개다. */
export const Turn = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
export type Turn = z.infer<typeof Turn>;

export const MAX_SPEED = 4;

export const Clip = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  duration: z.number().finite().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  rotation: z.number().int().default(0),
  /** AI 가 화면 방향이 옆으로 누웠다고 판단해 더한 보정 회전. width·height 는 보정 뒤 기준이다. */
  turn: Turn.optional(),
  hasAudio: z.boolean().default(true),
});
export type Clip = z.infer<typeof Clip>;

export const TimelineSegment = z
  .object({
    clipId: z.string().min(1),
    start: seconds,
    end: seconds,
    /** 재생 배속. 1 이상, 생략하면 1. 제품 시연의 말 없는 장면을 빠르게 보여 줄 때 쓴다. */
    speed: z.number().min(1).max(MAX_SPEED).optional(),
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

export const CaptionPosition = z.enum(["top", "middle", "bottom"]);
export type CaptionPosition = z.infer<typeof CaptionPosition>;

export const CaptionFont = z.enum(["pretendard", "black-han-sans", "jua", "suit", "paperlogy", "s-core-dream", "neujot", "gamdasal"]);
export type CaptionFont = z.infer<typeof CaptionFont>;

export const Template = z.object({
  id: z.string().min(1),
  subtitleStyle: SubtitleStyle,
  /** 자막 세로 위치. 생략하면 아래쪽. */
  captionPosition: CaptionPosition.optional(),
  /** 자막·카드 서체. 생략하면 pretendard. */
  captionFont: CaptionFont.optional(),
  /** 자막·후킹 문구 크기 배율(생략하면 1)과 세로 이동(px, 아래가 +). 수정 요청으로 바뀐다. */
  captionScale: z.number().min(0.6).max(1.6).optional(),
  captionOffsetY: z.number().int().min(-600).max(600).optional(),
  hookScale: z.number().min(0.6).max(1.6).optional(),
  hookOffsetY: z.number().int().min(-600).max(600).optional(),
  /** 영상 첫 장면 위에 크게 띄우는 후킹 문구. 생략하면 없음. */
  hookText: z.string().optional(),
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
    /** 사용자가 정한 영상 길이 상한(초). 생략하면 60초. */
    maxDuration: z.number().positive().max(MAX_DURATION_SEC).optional(),
    captions: z.array(Caption),
    /** 자막을 다시 만들 때(컷 구간을 고쳤을 때) 되살릴 용어 교정과 강조 단어 */
    captionHints: z
      .object({
        corrections: z.array(z.object({ from: z.string(), to: z.string() })),
        emphasis: z.array(z.string()),
      })
      .optional(),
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
      // 구간은 밀리초로 반올림하므로 클립 길이보다 최대 1ms 넘을 수 있다.
      if (seg.end > clip.duration + 2e-3) {
        ctx.addIssue({
          code: "custom",
          message: `segment end ${seg.end} exceeds clip duration ${clip.duration}`,
          path: ["timeline", i, "end"],
        });
      }
      total += segmentDuration(seg);
    });

    const limit = plan.maxDuration ?? MAX_DURATION_SEC;
    if (total > limit + 1e-6) {
      ctx.addIssue({
        code: "custom",
        message: `total duration ${total.toFixed(2)}s exceeds ${limit}s`,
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

/** 배속을 반영한 구간의 출력 길이(초). */
export function segmentDuration(seg: TimelineSegment): number {
  return (seg.end - seg.start) / (seg.speed ?? 1);
}

export function timelineDuration(timeline: TimelineSegment[]): number {
  return timeline.reduce((sum, seg) => sum + segmentDuration(seg), 0);
}
