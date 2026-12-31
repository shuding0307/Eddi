'use client';

import { useEffect, useState, useTransition } from 'react';

import type { PlanView, RenderJob } from '@/entities/render-job';
import { cn } from '@/shared/lib';
import { Button, Card } from '@/shared/ui';

import { approveCutsAction, editCutsAction } from '../api/reviewCuts.action';

interface Props {
  job: RenderJob;
  /** 반영을 시작했을 때. 작업 상태를 다시 읽어 오는 데 쓴다. */
  onChanged: () => void;
}

interface Item {
  index: number;
  isKept: boolean;
}

const seconds = (n: number) => `${n.toFixed(1)}초`;

/** 자막 없는 컷 편집본을 보여 주고, 구간을 지우거나 되살리고 순서를 바꾸게 한다. */
export function ReviewCuts({ job, onChanged }: Props) {
  const [plan, setPlan] = useState<PlanView>();
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let isCanceled = false;
    void fetch(`/api/jobs/${job.id}/plan`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<PlanView>) : undefined))
      .then((data) => {
        if (isCanceled || !data) return;
        setPlan(data);
        setItems(data.segments.map((s) => ({ index: s.index, isKept: true })));
      });
    return () => {
      isCanceled = true;
    };
  }, [job.id]);

  if (!plan) return <Card className="text-sm text-ink/60">컷 구간을 불러오는 중…</Card>;

  const order = items.filter((i) => i.isKept).map((i) => i.index);
  const isChanged = order.length !== items.length || order.some((v, i) => v !== i);
  const keptSeconds = order.reduce((sum, i) => {
    const seg = plan.segments[i]!;
    return sum + (seg.end - seg.start) / (seg.speed ?? 1);
  }, 0);

  const toggle = (pos: number) =>
    setItems((prev) => prev.map((it, i) => (i === pos ? { ...it, isKept: !it.isKept } : it)));
  const move = (pos: number, delta: -1 | 1) =>
    setItems((prev) => {
      const next = [...prev];
      const to = pos + delta;
      if (to < 0 || to >= next.length) return prev;
      [next[pos], next[to]] = [next[to]!, next[pos]!];
      return next;
    });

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
        <p className="font-semibold">1단계: 컷을 확인해 주세요.</p>
        <p className="mt-1 text-xs">
          자막 없이 컷만 편집한 영상이에요. 필요 없는 구간은 빼고, 순서를 바꾼 뒤 수정을 적용하면 영상이 다시 만들어져요. 컷이 마음에 들면 자막 단계로 넘어가세요.
        </p>
      </Card>

      <video
        key={job.step ?? job.status}
        src={`/api/jobs/${job.id}/video?stage=cuts&v=${encodeURIComponent(plan.segments.map((s) => `${s.clipId}${s.start}${s.end}`).join())}`}
        controls
        playsInline
        className="mx-auto aspect-[9/16] max-h-[60vh] rounded-xl bg-black"
      />

      <Card className="flex flex-col gap-2">
        <p className="text-sm font-semibold">
          구간 {order.length}/{items.length}개 · 약 {keptSeconds.toFixed(1)}초
        </p>
        <ol className="flex flex-col gap-2">
          {items.map((item, pos) => {
            const seg = plan.segments[item.index]!;
            return (
              <li
                key={item.index}
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3 text-sm',
                  item.isKept ? 'border-ink/15' : 'border-dashed border-ink/20 bg-ink/5 text-ink/40',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className={cn(!item.isKept && 'line-through')}>
                    {seg.text || <span className="text-ink/40">(말 없는 장면)</span>}
                  </span>
                  <span className="text-xs text-ink/50">
                    {seg.clipId} · {seconds(seg.start)} ~ {seconds(seg.end)}
                    {seg.speed && seg.speed > 1 ? ` · ${seg.speed}배속` : ''}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="위로"
                    disabled={isPending || pos === 0}
                    onClick={() => move(pos, -1)}
                    className="size-8 rounded-lg border border-ink/20 bg-white disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label="아래로"
                    disabled={isPending || pos === items.length - 1}
                    onClick={() => move(pos, 1)}
                    className="size-8 rounded-lg border border-ink/20 bg-white disabled:opacity-30"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    disabled={isPending || (item.isKept && order.length === 1)}
                    onClick={() => toggle(pos)}
                    className="h-8 rounded-lg border border-ink/20 bg-white px-3 text-xs font-semibold disabled:opacity-30"
                  >
                    {item.isKept ? '빼기' : '되살리기'}
                  </button>
                </span>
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
          onClick={() => run(() => editCutsAction(job.id, order))}
        >
          {isPending ? '반영하는 중…' : '수정 적용하고 다시 보기'}
        </Button>
        <Button
          type="button"
          disabled={isPending || isChanged}
          onClick={() => run(() => approveCutsAction(job.id))}
        >
          컷 확인 완료 · 자막 단계로
        </Button>
      </div>
      {isChanged && <p className="text-xs text-ink/60">고친 내용을 먼저 적용해야 다음 단계로 넘어갈 수 있어요.</p>}
    </div>
  );
}
