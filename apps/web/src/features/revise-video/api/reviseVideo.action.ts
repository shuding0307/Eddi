'use server';

import { z } from 'zod';

import { restoreVersion, reviseJob } from '@/entities/render-job/server';
import { MAX_NOTE_CHARS, MAX_REVISE_NOTES } from '@/shared/config';

const ratio = z.number().min(0).max(1);
const notesSchema = z
  .array(
    z.object({
      time: z.number().finite().nonnegative(),
      text: z.string().trim().min(1).max(MAX_NOTE_CHARS),
      circle: z.object({ x: ratio, y: ratio, r: ratio }).optional(),
    }),
  )
  .min(1)
  .max(MAX_REVISE_NOTES);

/** 표시한 수정 요청을 보내 새 버전을 만든다. 실패하면 이유를 돌려준다. */
export async function reviseVideoAction(jobId: string, notes: unknown): Promise<{ error?: string }> {
  const parsed = notesSchema.safeParse(notes);
  if (!parsed.success) return { error: '수정 요청을 확인해 주세요' };
  return (await reviseJob(jobId, parsed.data))
    ? {}
    : { error: '지금은 수정할 수 없어요. 새로 고침해 주세요' };
}

export async function restoreVersionAction(jobId: string, n: number): Promise<{ error?: string }> {
  return (await restoreVersion(jobId, n)) ? {} : { error: '그 버전으로 되돌릴 수 없어요' };
}
