'use client';

import { useState, useTransition } from 'react';

import type { RenderJob } from '@/entities/render-job';
import { CAPTION_POSITIONS, CAPTION_POSITION_LABEL, type CaptionPosition } from '@/shared/config';
import { cn } from '@/shared/lib';

import { changeCaptionPositionAction } from '../api/changeCaptionPosition.action';

interface Props {
  job: RenderJob;
  /** 다시 합성을 시작했을 때. 작업 상태를 다시 읽어 오는 데 쓴다. */
  onChanged: () => void;
}

/** 완성된 영상의 자막 위치를 위·가운데·아래로 바꾼다. 자막 단계만 다시 돌려 빠르다. */
export function CaptionPositionControl({ job, onChanged }: Props) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const change = (position: CaptionPosition) => {
    if (position === job.captionPosition) return;
    setError(undefined);
    startTransition(async () => {
      const result = await changeCaptionPositionAction(job.id, position);
      if (result.ok) onChanged();
      else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <span className="text-xs text-ink/60">자막 위치</span>
      <div className="flex gap-2">
        {CAPTION_POSITIONS.map((position) => (
          <button
            key={position}
            type="button"
            disabled={pending}
            onClick={() => change(position)}
            className={cn(
              'h-9 min-w-16 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50',
              job.captionPosition === position
                ? 'border-ink bg-ink text-paper'
                : 'border-ink/20 bg-white hover:border-ink/50',
            )}
          >
            {CAPTION_POSITION_LABEL[position]}
          </button>
        ))}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
