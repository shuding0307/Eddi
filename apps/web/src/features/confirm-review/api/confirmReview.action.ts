'use server';

import { confirmReview, getRenderJob, readReview } from '@/entities/render-job/server';

export interface ConfirmReviewResult {
  ok: boolean;
  message?: string;
}

/** 검토 대기 중인 작업에 사람이 고른 테이크를 반영하고 편집을 이어간다. */
export async function confirmReviewAction(
  jobId: string,
  choices: Record<string, number>,
): Promise<ConfirmReviewResult> {
  const job = await getRenderJob(jobId);
  if (!job || job.status !== 'review') return { ok: false, message: '확인할 수 있는 상태가 아니에요.' };

  const review = await readReview(jobId);
  if (!review) return { ok: false, message: '검토 정보를 찾지 못했어요.' };

  const valid = review.groups.every((g) => {
    const pick = choices[g.id];
    return Number.isInteger(pick) && pick !== undefined && pick >= 0 && pick < g.candidates.length;
  });
  if (!valid) return { ok: false, message: '모든 묶음에서 쓸 테이크를 골라 주세요.' };

  await confirmReview(job, choices);
  return { ok: true };
}
