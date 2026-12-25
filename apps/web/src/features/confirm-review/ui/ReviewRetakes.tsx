'use client';

import { useEffect, useState, useTransition } from 'react';

import type { RenderJob, ReviewState } from '@/entities/render-job';
import { cn } from '@/shared/lib';
import { Button, Card } from '@/shared/ui';

import { confirmReviewAction } from '../api/confirmReview.action';

interface Props {
  job: RenderJob;
  /** 반영을 시작했을 때. 작업 상태를 다시 읽어 오는 데 쓴다. */
  onConfirmed: () => void;
}

const clipNumber = (clipId: string) => Number(clipId.replace(/\D/g, '')) || 1;
const seconds = (n: number) => `${n.toFixed(1)}초`;

/** 같은 말을 여러 번 한 곳을 보여 주고, 어느 테이크를 쓸지 고르게 한다. 기본값은 AI 가 고른 마지막 테이크다. */
export function ReviewRetakes({ job, onConfirmed }: Props) {
  const [review, setReview] = useState<ReviewState>();
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/jobs/${job.id}/review`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<ReviewState>) : undefined))
      .then((data) => {
        if (cancelled || !data) return;
        setReview(data);
        setChoices(data.choices);
      });
    return () => {
      cancelled = true;
    };
  }, [job.id]);

  if (!review) return <Card className="text-sm text-ink/60">반복된 말을 불러오는 중…</Card>;

  const submit = () => {
    setError(undefined);
    startTransition(async () => {
      const result = await confirmReviewAction(job.id, choices);
      if (result.ok) onConfirmed();
      else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="bg-amber-50 text-sm text-amber-900">
        <p className="font-semibold">같은 말을 반복한 곳이 {review.groups.length}군데 있어요.</p>
        <p className="mt-1 text-xs">
          들어 보고 영상에 쓸 테이크를 골라 주세요. 처음에는 가장 완성된 마지막 테이크가 골라져 있어요.
        </p>
      </Card>

      {review.groups.map((group, gi) => (
        <Card key={group.id} className="flex flex-col gap-3">
          <p className="text-sm font-semibold">반복 {gi + 1}</p>
          {group.candidates.map((cand, ci) => {
            const selected = choices[group.id] === ci;
            return (
              <label
                key={ci}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg border p-3',
                  selected ? 'border-ink bg-ink/5' : 'border-ink/15',
                )}
              >
                <input
                  type="radio"
                  name={group.id}
                  checked={selected}
                  onChange={() => setChoices((prev) => ({ ...prev, [group.id]: ci }))}
                  className="mt-1 size-4 accent-ink"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className="text-sm">
                    {cand.text}
                    {ci === group.picked && <span className="ml-2 text-xs text-ink/50">(추천)</span>}
                  </span>
                  <span className="text-xs text-ink/50">
                    {cand.clipId} · {seconds(cand.start)} ~ {seconds(cand.end)}
                  </span>
                  <video
                    src={`/api/jobs/${job.id}/clips/${clipNumber(cand.clipId)}#t=${cand.start},${cand.end}`}
                    controls
                    preload="metadata"
                    playsInline
                    className="h-28 w-fit max-w-full rounded-md bg-black"
                  />
                </span>
              </label>
            );
          })}
        </Card>
      ))}

      {error && <p className="text-sm text-red-600">{error}</p>}
      <Button type="button" onClick={submit} disabled={pending} className="self-start">
        {pending ? '반영하는 중…' : '이대로 편집 이어가기'}
      </Button>
    </div>
  );
}
