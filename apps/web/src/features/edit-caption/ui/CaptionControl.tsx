'use client';

import { useState, useTransition } from 'react';

import type { RenderJob } from '@/entities/render-job';
import {
  CAPTION_FONTS,
  CAPTION_FONT_LABEL,
  CAPTION_POSITIONS,
  CAPTION_POSITION_LABEL,
} from '@/shared/config';
import { cn } from '@/shared/lib';

import { type CaptionEdit, editCaptionAction } from '../api/editCaption.action';

interface Props {
  job: RenderJob;
  /** 다시 합성을 시작했을 때. 작업 상태를 다시 읽어 오는 데 쓴다. */
  onChanged: () => void;
}

/** 완성된 영상의 자막 서체와 위치를 바꾼다. 자막 단계만 다시 돌려 빠르다. */
export function CaptionControl({ job, onChanged }: Props) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const change = (edit: CaptionEdit) => {
    setError(undefined);
    startTransition(async () => {
      const result = await editCaptionAction(job.id, edit);
      if (result.ok) onChanged();
      else setError(result.message);
    });
  };

  const button = (active: boolean, label: string, onClick: () => void) => (
    <button
      key={label}
      type="button"
      disabled={pending || active}
      onClick={onClick}
      className={cn(
        'h-9 min-w-16 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50',
        active ? 'border-ink bg-ink text-paper' : 'border-ink/20 bg-white hover:border-ink/50',
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex flex-col items-center gap-2">
        <span className="text-xs text-ink/60">자막 서체</span>
        <div className="flex flex-wrap justify-center gap-2">
          {CAPTION_FONTS.map((font) =>
            button(job.captionFont === font, CAPTION_FONT_LABEL[font], () => change({ font })),
          )}
        </div>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-xs text-ink/60">자막 위치</span>
        <div className="flex gap-2">
          {CAPTION_POSITIONS.map((position) =>
            button(job.captionPosition === position, CAPTION_POSITION_LABEL[position], () => change({ position })),
          )}
        </div>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
