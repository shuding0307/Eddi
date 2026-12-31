'use client';

import Link from 'next/link';

import { JobStatusBadge, type RenderJob } from '@/entities/render-job';
import { VIDEO_TYPE_INFO } from '@/entities/video-type';
import { CancelButton } from '@/features/cancel-render-job';
import { ReviewRetakes } from '@/features/confirm-review';
import { CaptionControl } from '@/features/edit-caption';
import { ReviewCaptions } from '@/features/review-captions';
import { ReviewCuts } from '@/features/review-cuts';
import { RetryForm } from '@/features/retry-render-job';
import { JobProgress, useRenderJobPolling } from '@/features/track-render-job';
import { CAPTION_FONT_LABEL, CAPTION_POSITION_LABEL } from '@/shared/config';
import { Card } from '@/shared/ui';

interface Props {
  initialJob: RenderJob;
}

/** 작업 한 건의 진행 상황, 실패 사유, 완성 영상을 한 블록으로 보여 준다. */
export function RenderJobPanel({ initialJob }: Props) {
  const { job, refresh } = useRenderJobPolling(initialJob);

  return (
    <div className="flex flex-col gap-5">
      {job.projectId && (
        <Link href={`/projects/${job.projectId}`} className="text-xs text-ink/60 hover:text-ink">
          ← 프로젝트로 돌아가기
        </Link>
      )}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{VIDEO_TYPE_INFO[job.type].label} 편집</h1>
        <JobStatusBadge status={job.status} />
      </div>

      <Card className="flex flex-col gap-1 text-sm">
        <span className="whitespace-pre-wrap">{job.description}</span>
        <span className="text-xs text-ink/50">클립 {job.clipNames.length}개 · {job.clipNames.join(', ')}</span>
        {job.referenceNames && job.referenceNames.length > 0 && (
          <span className="text-xs text-ink/70">참고 이미지 {job.referenceNames.length}장</span>
        )}
        {job.script && <span className="text-xs text-ink/70">대본 {job.script.split(/\n/).filter(Boolean).length}줄로 편집</span>}
        {job.hookText && <span className="text-xs text-ink/70">후킹 문구: {job.hookText}</span>}
        {job.prompt && <span className="text-xs text-ink/70">AI 요청: {job.prompt}</span>}
        <span className="text-xs text-ink/50">
          길이 최대 {job.durationSec}초
          {job.autoProceed === false ? ' · 단계별 확인' : ' · 자동 진행'}
          {job.speedUp && ' · 시연 장면 배속'}
          {job.autoRotate && ' · 누운 영상 자동 회전'}
          {` · 자막 ${CAPTION_FONT_LABEL[job.captionFont]} / ${CAPTION_POSITION_LABEL[job.captionPosition]}`}
        </span>
      </Card>

      {job.notes && job.notes.length > 0 && (
        <Card className="bg-amber-50 text-sm text-amber-900">
          <ul className="flex flex-col gap-1">
            {job.notes.map((note) => (
              <li key={note}>• {note}</li>
            ))}
          </ul>
        </Card>
      )}

      {job.status !== 'done' && job.status !== 'failed' && job.status !== 'canceled' && (
        <Card className="flex flex-col gap-4">
          <JobProgress job={job} />
          <CancelButton jobId={job.id} onCanceled={() => void refresh()} />
        </Card>
      )}

      {job.status === 'review' && <ReviewRetakes job={job} onConfirmed={() => void refresh()} />}

      {job.status === 'review-cuts' && <ReviewCuts job={job} onChanged={() => void refresh()} />}

      {job.status === 'review-captions' && (
        <div className="flex flex-col gap-4">
          <video
            key={job.finishedAt}
            src={`/api/jobs/${job.id}/video?v=${encodeURIComponent(job.finishedAt ?? '')}`}
            controls
            playsInline
            className="mx-auto aspect-[9/16] max-h-[60vh] rounded-xl bg-black"
          />
          <ReviewCaptions job={job} onChanged={() => void refresh()} />
          <CaptionControl job={job} onChanged={() => void refresh()} />
        </div>
      )}

      {job.status === 'canceled' && (
        <Card className="text-sm text-ink/70">
          <p className="font-semibold">편집을 취소했어요.</p>
          <p className="mt-1 text-xs">아래에서 같은 설정으로 다시 편집하거나 새로 만들 수 있어요.</p>
        </Card>
      )}

      {job.status === 'failed' && (
        <Card className="border-red-200 bg-red-50 text-sm text-red-800">
          <p className="font-semibold">편집에 실패했어요.</p>
          {job.error && <pre className="mt-2 whitespace-pre-wrap text-xs">{job.error}</pre>}
        </Card>
      )}

      {(job.status === 'done' || job.status === 'failed' || job.status === 'canceled') && (
        <Card className="flex flex-col gap-4">
          <RetryForm jobId={job.id} initialPrompt={job.prompt} initialHook={job.hookText} referenceCount={job.referenceNames?.length ?? 0} initialScript={job.script} />
          <Link href="/" className="self-start text-sm font-semibold underline underline-offset-4">
            새로 만들기
          </Link>
        </Card>
      )}

      {job.status === 'done' && (
        <div className="flex flex-col gap-3">
          <video
            key={job.finishedAt}
            src={`/api/jobs/${job.id}/video?v=${encodeURIComponent(job.finishedAt ?? '')}`}
            controls
            playsInline
            className="mx-auto aspect-[9/16] max-h-[70vh] rounded-xl bg-black"
          />
          <CaptionControl job={job} onChanged={() => void refresh()} />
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
