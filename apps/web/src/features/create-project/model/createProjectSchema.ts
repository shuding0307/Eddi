import { z } from 'zod';

import { MAX_GUIDELINES_LENGTH, MAX_PROJECT_NAME_LENGTH } from '@/entities/project';
import { VIDEO_TYPES } from '@/entities/video-type';

export const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '프로젝트 이름을 적어 주세요.')
    .max(MAX_PROJECT_NAME_LENGTH, `이름은 ${MAX_PROJECT_NAME_LENGTH}자까지 적을 수 있어요.`)
    .refine((v) => !v.startsWith('-'), '이름은 -로 시작할 수 없어요.'),
  type: z.enum(VIDEO_TYPES, { message: '영상 유형을 선택해 주세요.' }),
  guidelines: z
    .string()
    .trim()
    .max(MAX_GUIDELINES_LENGTH, `편집 가이드는 ${MAX_GUIDELINES_LENGTH}자까지 적을 수 있어요.`),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export function readCreateProjectForm(form: FormData) {
  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === 'string' ? v : '';
  };
  return { name: text('name'), type: form.get('type'), guidelines: text('guidelines') };
}
