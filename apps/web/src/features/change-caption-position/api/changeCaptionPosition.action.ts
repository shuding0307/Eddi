'use server';

import { getRenderJob, rerenderJob, updateJob } from '@/entities/render-job/server';
import { CAPTION_POSITIONS, type CaptionPosition } from '@/shared/config';

/** 끝난 작업의 자막 위치를 바꿔 저장된 계획으로 영상을 다시 합성한다(분석·AI 호출 없음). */
export async function changeCaptionPositionAction(
  jobId: string,
  position: CaptionPosition,
): Promise<{ ok: boolean; message?: string }> {
  const job = await getRenderJob(jobId);
  if (!job || job.status !== 'done') return { ok: false, message: '끝난 작업만 바꿀 수 있어요.' };
  if (!(CAPTION_POSITIONS as readonly string[]).includes(position)) {
    return { ok: false, message: '알 수 없는 위치예요.' };
  }
  const next = await updateJob(jobId, { captionPosition: position });
  await rerenderJob(next);
  return { ok: true };
}
