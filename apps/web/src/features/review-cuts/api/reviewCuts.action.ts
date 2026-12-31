'use server';

import { approveCuts, editCuts, getRenderJob, readPlanView } from '@/entities/render-job/server';

export interface ReviewCutsResult {
  ok: boolean;
  message?: string;
}

/** 컷 확인에서 고친 결과(남길 구간 번호를 영상 순서대로)를 반영하고 컷 편집본을 다시 만든다. */
export async function editCutsAction(jobId: string, order: number[]): Promise<ReviewCutsResult> {
  const job = await getRenderJob(jobId);
  if (!job || job.status !== 'review-cuts') return { ok: false, message: '컷을 확인할 수 있는 상태가 아니에요.' };

  const plan = await readPlanView(jobId);
  if (!plan) return { ok: false, message: '편집 계획을 찾지 못했어요.' };
  if (order.length === 0) return { ok: false, message: '구간을 하나 이상 남겨 주세요.' };
  const valid =
    new Set(order).size === order.length &&
    order.every((i) => Number.isInteger(i) && i >= 0 && i < plan.segments.length);
  if (!valid) return { ok: false, message: '구간 목록이 올바르지 않아요. 새로고침 후 다시 시도해 주세요.' };

  await editCuts(job, order);
  return { ok: true };
}

/** 컷을 확정하고 자막 단계로 넘어간다. */
export async function approveCutsAction(jobId: string): Promise<ReviewCutsResult> {
  const job = await getRenderJob(jobId);
  if (!job || job.status !== 'review-cuts') return { ok: false, message: '컷을 확인할 수 있는 상태가 아니에요.' };
  await approveCuts(job);
  return { ok: true };
}
