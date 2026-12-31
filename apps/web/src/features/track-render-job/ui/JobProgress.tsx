import { STEP_LABEL, type RenderJob, type RenderStep } from '@/entities/render-job';
import { cn } from '@/shared/lib';

interface Props {
  job: RenderJob;
}

const ORDER: RenderStep[] = ['analyze', 'plan', 'edit', 'compose'];

/** 사람의 확인을 기다리는 상태에서 이미 끝난 마지막 단계 번호. 확인 대기가 아니면 -1. */
function reviewedUntil(status: RenderJob['status']): number {
  if (status === 'review') return 1;
  if (status === 'review-cuts') return 2;
  if (status === 'review-captions') return 3;
  return -1;
}

export function JobProgress({ job }: Props) {
  const current = job.step ? ORDER.indexOf(job.step) : -1;

  return (
    <ol className="flex flex-col gap-2">
      {ORDER.map((step, i) => {
        const isDone = job.status === 'done' || i < current || i <= reviewedUntil(job.status);
        const isActive = job.status === 'running' && i === current;
        return (
          <li key={step} className="flex items-center gap-3 text-sm">
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full text-xs font-bold',
                isDone && 'bg-ink text-paper',
                isActive && 'animate-pulse bg-accent text-white',
                !isDone && !isActive && 'bg-ink/10 text-ink/40',
              )}
            >
              {isDone ? '✓' : i + 1}
            </span>
            <span className={cn(!isDone && !isActive && 'text-ink/40', isActive && 'font-semibold')}>
              {STEP_LABEL[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
