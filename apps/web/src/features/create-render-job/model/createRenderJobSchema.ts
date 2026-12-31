import { z } from 'zod';

import { VIDEO_TYPES } from '@/entities/video-type';
import {
  CAPTION_FONTS,
  CAPTION_POSITIONS,
  DEFAULT_CAPTION_FONT,
  DEFAULT_CAPTION_POSITION,
  DEFAULT_DURATION_SEC,
  DURATION_OPTIONS,
  MAX_CLIPS,
  MAX_CLIP_MB,
  MAX_DESCRIPTION_LENGTH,
  MAX_HOOK_LENGTH,
  MAX_REFERENCES,
  MAX_REFERENCE_MB,
} from '@/shared/config';

const SPEED_UP_TYPES = new Set<string>(['product-demo', 'reaction']);

export const createRenderJobSchema = z.object({
  projectId: z.uuid().optional(),
  type: z.enum(VIDEO_TYPES, { message: '영상 유형을 선택해 주세요.' }),
  description: z
    .string()
    .trim()
    .min(1, '어떤 영상인지 설명을 적어 주세요.')
    .max(MAX_DESCRIPTION_LENGTH, `설명은 ${MAX_DESCRIPTION_LENGTH}자까지 적을 수 있어요.`),
  durationSec: z
    .number()
    .refine((n) => (DURATION_OPTIONS as readonly number[]).includes(n), '영상 길이를 선택해 주세요.'),
  /** 단계마다 멈추지 않고 완성본까지 자동으로 진행 */
  autoProceed: z.boolean(),
  speedUp: z.boolean(),
  autoRotate: z.boolean(),
  captionPosition: z.enum(CAPTION_POSITIONS),
  captionFont: z.enum(CAPTION_FONTS),
  script: z.string().trim().optional(),
  productName: z.string().trim().max(60).optional(),
  cta: z.string().trim().max(60).optional(),
  hookText: z.string().trim().max(MAX_HOOK_LENGTH, `후킹 문구는 ${MAX_HOOK_LENGTH}자까지 적을 수 있어요.`).optional(),
  references: z
    .array(
      z
        .instanceof(File)
        .refine((f) => f.type.startsWith('image/'), '참고 이미지는 이미지 파일만 올릴 수 있어요.')
        .refine((f) => f.size <= MAX_REFERENCE_MB * 1024 * 1024, `이미지 하나는 ${MAX_REFERENCE_MB}MB 이하여야 해요.`),
    )
    .max(MAX_REFERENCES, `참고 이미지는 ${MAX_REFERENCES}장까지 올릴 수 있어요.`),
  clips: z
    .array(
      z
        .instanceof(File)
        .refine((f) => f.type.startsWith('video/'), '영상 파일만 올릴 수 있어요.')
        .refine((f) => f.size <= MAX_CLIP_MB * 1024 * 1024, `클립 하나는 ${MAX_CLIP_MB}MB 이하여야 해요.`),
    )
    .min(1, '클립을 한 개 이상 올려 주세요.')
    .max(MAX_CLIPS, `클립은 ${MAX_CLIPS}개까지 올릴 수 있어요.`),
});

export type CreateRenderJobInput = z.infer<typeof createRenderJobSchema>;

/** FormData 를 스키마 입력 모양으로 바꾼다. 빈 문자열 선택 항목은 없는 것으로 본다. */
export function readCreateRenderJobForm(form: FormData) {
  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === 'string' && v.trim() ? v : undefined;
  };
  return {
    projectId: text('projectId'),
    type: form.get('type'),
    description: form.get('description') ?? '',
    durationSec: Number(form.get('durationSec') ?? DEFAULT_DURATION_SEC),
    // 체크박스는 체크했을 때만 값이 온다. 배속은 시연 화면이 있는 제품 시연·반응형에서만 의미가 있다.
    speedUp: SPEED_UP_TYPES.has(String(form.get('type'))) && form.get('speedUp') === 'on',
    autoRotate: form.get('autoRotate') === 'on',
    autoProceed: form.get('autoProceed') === 'on',
    captionPosition: form.get('captionPosition') ?? DEFAULT_CAPTION_POSITION,
    captionFont: form.get('captionFont') ?? DEFAULT_CAPTION_FONT,
    script: text('script'),
    productName: text('productName'),
    cta: text('cta'),
    hookText: text('hookText'),
    references: form.getAll('references').filter((f): f is File => f instanceof File && f.size > 0),
    clips: form.getAll('clips').filter((f): f is File => f instanceof File && f.size > 0),
  };
}
