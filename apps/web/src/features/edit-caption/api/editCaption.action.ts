'use server';

import { getRenderJob, rerenderJob, updateJob } from '@/entities/render-job/server';
import { CAPTION_FONTS, CAPTION_POSITIONS, type CaptionFont, type CaptionPosition } from '@/shared/config';

export interface CaptionEdit {
  position?: CaptionPosition;
  font?: CaptionFont;
}

/** 끝났거나 자막 확인 중인 작업의 자막 위치·서체를 바꿔 저장된 계획으로 영상을 다시 합성한다(분석·AI 호출 없음). */
export async function editCaptionAction(jobId: string, edit: CaptionEdit): Promise<{ ok: boolean; message?: string }> {
  const job = await getRenderJob(jobId);
  if (!job || (job.status !== 'done' && job.status !== 'review-captions')) {
    return { ok: false, message: '끝났거나 자막을 확인 중인 작업만 바꿀 수 있어요.' };
  }
  if (edit.position && !(CAPTION_POSITIONS as readonly string[]).includes(edit.position)) {
    return { ok: false, message: '알 수 없는 위치예요.' };
  }
  if (edit.font && !(CAPTION_FONTS as readonly string[]).includes(edit.font)) {
    return { ok: false, message: '알 수 없는 서체예요.' };
  }
  const next = await updateJob(jobId, {
    ...(edit.position ? { captionPosition: edit.position } : {}),
    ...(edit.font ? { captionFont: edit.font } : {}),
  });
  await rerenderJob(next);
  return { ok: true };
}
