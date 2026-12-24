'use client';

import { useEffect, useState } from 'react';

import type { RenderJob } from '@/entities/render-job';

const INTERVAL_MS = 2000;

/** 작업이 끝나거나 실패할 때까지 상태를 주기적으로 다시 읽는다. */
export function useRenderJobPolling(initial: RenderJob): RenderJob {
  const [job, setJob] = useState(initial);

  useEffect(() => {
    if (job.status === 'done' || job.status === 'failed') return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/jobs/${job.id}`, { cache: 'no-store' });
        if (res.ok) setJob((await res.json()) as RenderJob);
      } catch {
        // 일시적인 네트워크 오류는 다음 주기에 다시 시도한다.
      }
    }, INTERVAL_MS);
    return () => clearInterval(timer);
  }, [job.id, job.status]);

  return job;
}
