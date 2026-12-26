'use client';

import { useState, useTransition } from 'react';

import { cancelRenderJobAction } from '../api/cancelRenderJob.action';

interface Props {
  jobId: string;
  /** 취소를 요청했을 때. 작업 상태를 다시 읽어 오는 데 쓴다. */
  onCanceled: () => void;
}

/** 대기·편집 중인 작업을 취소한다. 취소하면 그 작업은 되돌릴 수 없고, 다시 편집으로 새 작업을 만들 수 있다. */
export function CancelButton({ jobId, onCanceled }: Props) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const cancel = () => {
    if (!window.confirm('편집을 취소할까요? 진행 중인 작업은 중단되고 되돌릴 수 없어요.')) return;
    setError(undefined);
    startTransition(async () => {
      const result = await cancelRenderJobAction(jobId);
      if (!result.ok) setError(result.message);
      onCanceled();
    });
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={cancel}
        disabled={pending}
        className="h-9 rounded-lg border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
      >
        {pending ? '취소하는 중…' : '편집 취소'}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
