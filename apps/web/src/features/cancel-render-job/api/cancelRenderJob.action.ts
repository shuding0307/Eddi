'use server';

import { cancelRenderJob } from '@/entities/render-job/server';

/** 편집 중인 작업을 취소한다. 이미 끝났거나 없는 작업이면 ok: false. */
export async function cancelRenderJobAction(jobId: string): Promise<{ ok: boolean; message?: string }> {
  const canceled = await cancelRenderJob(jobId);
  return canceled ? { ok: true } : { ok: false, message: '취소할 수 없는 상태예요. 이미 끝났을 수 있어요.' };
}
