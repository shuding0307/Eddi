'use client';

import { useCallback, useEffect, useState } from 'react';

import type { RenderJob } from '@/entities/render-job';

const INTERVAL_MS = 2000;

/** 작업이 끝나거나 실패할 때까지 상태를 주기적으로 다시 읽는다. 상태를 바꾸는 동작 직후에는 `refresh` 로 바로 읽는다. */
export function useRenderJobPolling(initial: RenderJob): { job: RenderJob; refresh: () => Promise<void> } {
  const [job, setJob] = useState(initial);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/jobs/${initial.id}`, { cache: 'no-store' });
      if (res.ok) setJob((await res.json()) as RenderJob);
    } catch {
      // 일시적인 네트워크 오류는 다음 주기에 다시 시도한다.
    }
  }, [initial.id]);

  useEffect(() => {
    if (job.status === 'done' || job.status === 'failed' || job.status === 'canceled') return;
    const timer = setInterval(() => void refresh(), INTERVAL_MS);
    return () => clearInterval(timer);
  }, [job.status, refresh]);

  return { job, refresh };
}
