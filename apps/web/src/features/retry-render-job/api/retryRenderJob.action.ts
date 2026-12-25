'use server';

import { redirect } from 'next/navigation';

import {
  copyClips,
  createJob,
  getRenderJob,
  startRenderJob,
  updateJob,
} from '@/entities/render-job/server';

/**
 * 끝났거나 실패한 작업을 같은 클립·설정으로 새 작업으로 다시 편집한다.
 * 원본 작업은 그대로 두어 결과를 비교할 수 있다.
 */
export async function retryRenderJobAction(jobId: string): Promise<void> {
  const source = await getRenderJob(jobId);
  if (!source || (source.status !== 'done' && source.status !== 'failed')) {
    redirect(`/jobs/${jobId}`);
  }

  const job = await createJob({
    type: source.type,
    description: source.description,
    productName: source.productName,
    cta: source.cta,
    clipNames: source.clipNames,
    durationSec: source.durationSec,
    speedUp: source.speedUp,
    autoRotate: source.autoRotate,
    captionPosition: source.captionPosition,
    captionFont: source.captionFont,
    retryOf: source.id,
  });

  try {
    startRenderJob(job, await copyClips(source.id, job.id));
  } catch (err) {
    await updateJob(job.id, { status: 'failed', error: err instanceof Error ? err.message : String(err) });
  }
  redirect(`/jobs/${job.id}`);
}
