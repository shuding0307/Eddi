'use client';

import { useEffect, useState, useTransition } from 'react';

import type { PlanCaption, PlanView, RenderJob } from '@/entities/render-job';
import { cn } from '@/shared/lib';
import { Button, Card } from '@/shared/ui';

import { approveCaptionsAction, editCaptionTextsAction } from '../api/reviewCaptions.action';

interface Props {
  job: RenderJob;
  /** 반영을 시작했을 때. 작업 상태를 다시 읽어 오는 데 쓴다. */
  onChanged: () => void;
}

interface TextEdit {
  index: number;
  text?: string;
  remove?: boolean;
}

interface Draft {
  text: string;
  isRemoved: boolean;
}

const seconds = (n: number) => `${n.toFixed(1)}초`;

/** 자막을 입힌 영상을 보여 주고, 자막 문구를 고치거나 지우게 한다. */
export function ReviewCaptions({ job, onChanged }: Props) {
  const [captions, setCaptions] = useState<PlanCaption[]>();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let isCanceled = false;
    void fetch(`/api/jobs/${job.id}/plan`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<PlanView>) : undefined))
      .then((data) => {
        if (isCanceled || !data) return;
        setCaptions(data.captions);
        setDrafts(data.captions.map((c) => ({ text: c.text, isRemoved: false })));
      });
    return () => {
      isCanceled = true;
    };
  }, [job.id, job.finishedAt]);

  if (!captions) return <Card className="text-sm text-ink/60">자막을 불러오는 중…</Card>;

  const edits = captions.flatMap<TextEdit>((c, i) => {
    const d = drafts[i];
    if (!d) return [];
    if (d.isRemoved) return [{ index: c.index, remove: true }];
    return d.text.trim() !== c.text ? [{ index: c.index, text: d.text }] : [];
  });
  const isChanged = edits.length > 0;

  const update = (i: number, patch: Partial<Draft>) =>
    setDrafts((prev) => prev.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  const run = (task: () => Promise<{ ok: boolean; message?: string }>) => {
    setError(undefined);
    startTransition(async () => {
      const result = await task();
      if (result.ok) onChanged();
      else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="bg-amber-50 text-sm text-amber-900">
        <p className="font-semibold">2단계: 자막을 확인해 주세요.</p>
        <p className="mt-1 text-xs">
          자막 문구를 고치거나 필요 없는 자막을 지운 뒤 수정을 적용하면 영상에 다시 입혀져요. 서체와 위치는 아래에서 바꿀 수 있어요. 마음에 들면 완료해 주세요.
        </p>
      </Card>

      <Card className="flex flex-col gap-2">
        <p className="text-sm font-semibold">자막 {captions.length - drafts.filter((d) => d.isRemoved).length}개</p>
        {captions.length === 0 && <p className="text-sm text-ink/50">이 영상에는 자막이 없어요.</p>}
        <ol className="flex flex-col gap-2">
          {captions.map((c, i) => {
            const d = drafts[i];
            if (!d) return null;
            return (
              <li key={c.index} className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-xs text-ink/50">
                  {seconds(c.start)} ~ {seconds(c.end)}
                </span>
                <input
                  value={d.text}
                  disabled={isPending || d.isRemoved}
                  onChange={(e) => update(i, { text: e.target.value })}
                  aria-label={`자막 ${i + 1}`}
                  className={cn(
                    'min-w-0 flex-1 rounded-lg border border-ink/20 bg-white px-3 py-2 text-sm outline-none focus:border-ink',
                    d.isRemoved && 'bg-ink/5 text-ink/40 line-through',
                  )}
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => update(i, { isRemoved: !d.isRemoved })}
                  className="h-9 shrink-0 rounded-lg border border-ink/20 bg-white px-3 text-xs font-semibold disabled:opacity-30"
                >
                  {d.isRemoved ? '되살리기' : '삭제'}
                </button>
              </li>
            );
          })}
        </ol>
      </Card>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={isChanged ? 'primary' : 'ghost'}
          disabled={isPending || !isChanged}
          onClick={() => run(() => editCaptionTextsAction(job.id, edits))}
        >
          {isPending ? '반영하는 중…' : '수정 적용하고 다시 보기'}
        </Button>
        <Button type="button" disabled={isPending || isChanged} onClick={() => run(() => approveCaptionsAction(job.id))}>
          자막 확인 완료
        </Button>
      </div>
      {isChanged && <p className="text-xs text-ink/60">고친 내용을 먼저 적용해야 완료할 수 있어요.</p>}
    </div>
  );
}
