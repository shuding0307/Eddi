import { cn } from '@/shared/lib';

import { type RenderStatus, isReviewStatus } from '../model/types';

interface Props {
  status: RenderStatus;
}

const LABEL: Record<RenderStatus, string> = {
  queued: '대기 중',
  running: '편집 중',
  review: '확인 필요',
  'review-cuts': '컷 확인',
  'review-captions': '자막 확인',
  done: '완료',
  failed: '실패',
  canceled: '취소됨',
};

export function JobStatusBadge({ status }: Props) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold',
        status === 'done' && 'bg-emerald-100 text-emerald-800',
        status === 'failed' && 'bg-red-100 text-red-700',
        status === 'canceled' && 'bg-ink/10 text-ink/60',
        (status === 'queued' || isReviewStatus(status) || status === 'running') && 'bg-amber-100 text-amber-800',
      )}
    >
      {LABEL[status]}
    </span>
  );
}
