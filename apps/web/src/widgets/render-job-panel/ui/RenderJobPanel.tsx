'use client';

import { JobStatusBadge, type RenderJob } from '@/entities/render-job';
import { VIDEO_TYPE_INFO } from '@/entities/video-type';
import { JobProgress, useRenderJobPolling } from '@/features/track-render-job';
import { Card } from '@/shared/ui';

interface Props {
  initialJob: RenderJob;
}

/** 작업 한 건의 진행 상황, 실패 사유, 완성 영상을 한 블록으로 보여 준다. */
export function RenderJobPanel({ initialJob }: Props) {
  const job = useRenderJobPolling(initialJob);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{VIDEO_TYPE_INFO[job.type].label} 편집</h1>
        <JobStatusBadge status={job.status} />
      </div>

      <Card className="flex flex-col gap-1 text-sm">
        <span className="whitespace-pre-wrap">{job.description}</span>
        <span className="text-xs text-ink/50">클립 {job.clipNames.length}개 · {job.clipNames.join(', ')}</span>
      </Card>

      {job.status !== 'done' && job.status !== 'failed' && (
        <Card>
          <JobProgress job={job} />
        </Card>
      )}

      {job.status === 'failed' && (
        <Card className="border-red-200 bg-red-50 text-sm text-red-800">
          <p className="font-semibold">편집에 실패했어요.</p>
          {job.error && <pre className="mt-2 whitespace-pre-wrap text-xs">{job.error}</pre>}
        </Card>
      )}

      {job.status === 'done' && (
        <div className="flex flex-col gap-3">
          <video
            src={`/api/jobs/${job.id}/video`}
            controls
            playsInline
            className="mx-auto aspect-[9/16] max-h-[70vh] rounded-xl bg-black"
          />
          <a
            href={`/api/jobs/${job.id}/video?download=1`}
            className="self-center text-sm font-semibold underline underline-offset-4"
          >
            mp4 내려받기
          </a>
          <p className="text-center text-xs text-ink/50">
            {job.planSource === 'fallback'
              ? 'AI 계획이 실패해 기본 규칙(무음 제거)으로 편집했어요.'
              : job.aiLabel
                ? `AI 편집 계획: ${job.aiLabel}`
                : null}
          </p>
        </div>
      )}
    </div>
  );
}
