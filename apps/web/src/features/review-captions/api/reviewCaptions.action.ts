'use server';

import {
  type CaptionTextEdit,
  approveCaptions,
  editCaptionTexts,
  getRenderJob,
  readPlanView,
} from '@/entities/render-job/server';

export interface ReviewCaptionsResult {
  ok: boolean;
  message?: string;
}

const MAX_CAPTION_LENGTH = 200;

/** 자막 확인에서 고친 문구·삭제를 반영하고 자막을 다시 입힌다. */
export async function editCaptionTextsAction(jobId: string, edits: CaptionTextEdit[]): Promise<ReviewCaptionsResult> {
  const job = await getRenderJob(jobId);
  if (!job || job.status !== 'review-captions') return { ok: false, message: '자막을 확인할 수 있는 상태가 아니에요.' };
  if (edits.length === 0) return { ok: false, message: '고친 내용이 없어요.' };

  const plan = await readPlanView(jobId);
  if (!plan) return { ok: false, message: '편집 계획을 찾지 못했어요.' };
  for (const e of edits) {
    if (!Number.isInteger(e.index) || e.index < 0 || e.index >= plan.captions.length) {
      return { ok: false, message: '자막 목록이 올바르지 않아요. 새로고침 후 다시 시도해 주세요.' };
    }
    if (!e.remove && (typeof e.text !== 'string' || !e.text.trim())) {
      return { ok: false, message: '자막 문구를 비울 수 없어요. 지우려면 삭제를 눌러 주세요.' };
    }
    if (e.text && e.text.length > MAX_CAPTION_LENGTH) {
      return { ok: false, message: `자막은 ${MAX_CAPTION_LENGTH}자까지 적을 수 있어요.` };
    }
  }

  await editCaptionTexts(job, edits.map(({ index, text, remove }) => ({ index, ...(remove ? { remove } : { text }) })));
  return { ok: true };
}

/** 자막 확인을 끝내고 영상을 완성한다. */
export async function approveCaptionsAction(jobId: string): Promise<ReviewCaptionsResult> {
  const job = await getRenderJob(jobId);
  if (!job || job.status !== 'review-captions') return { ok: false, message: '자막을 확인할 수 있는 상태가 아니에요.' };
  await approveCaptions(jobId);
  return { ok: true };
}
