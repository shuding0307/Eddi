'use client';

import { useEffect, useRef, useState, useTransition } from 'react';

import type { RenderJob, ReviseNote } from '@/entities/render-job';
import { MAX_NOTE_CHARS, MAX_REVISE_NOTES } from '@/shared/config';
import { cn } from '@/shared/lib';
import { Button, Card } from '@/shared/ui';

import { restoreVersionAction, reviseVideoAction } from '../api/reviseVideo.action';

interface Props {
  job: RenderJob;
  onChanged: () => void;
}

type Circle = NonNullable<ReviseNote['circle']>;

/** 끌지 않고 누르기만 했을 때의 동그라미 크기(화면 너비 대비) */
const TAP_RADIUS = 0.08;

const clock = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;

function Ring({ circle, label }: { circle: Circle; label?: number }) {
  return (
    <span
      className="pointer-events-none absolute aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-red-500"
      style={{ left: `${circle.x * 100}%`, top: `${circle.y * 100}%`, width: `${circle.r * 200}%` }}
    >
      {label !== undefined && (
        <span className="absolute -top-2 -right-2 rounded-full bg-red-500 px-1.5 text-xs font-bold text-white">
          {label}
        </span>
      )}
    </span>
  );
}

/** 영상을 멈추고 동그라미를 친 뒤 한 줄을 적어 고치고, 반영할 때마다 버전이 쌓인다. */
export function ReviseVideo({ job, onChanged }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [circle, setCircle] = useState<Circle>();
  const [dragFrom, setDragFrom] = useState<{ x: number; y: number }>();
  const [text, setText] = useState('');
  const [notes, setNotes] = useState<ReviseNote[]>([]);
  const [viewing, setViewing] = useState<number>();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const versions = job.versions ?? [];
  const latest = versions.at(-1)?.n;
  const isOld = viewing !== undefined && viewing !== latest;
  const shown = versions.find((v) => v.n === (viewing ?? latest));
  const src = `/api/jobs/${job.id}/video?v=${encodeURIComponent(job.finishedAt ?? '')}${isOld ? `&version=${viewing}` : ''}`;

  // 서버가 그린 video 는 화면 코드가 붙기 전에 정보를 다 읽을 수 있어, 이벤트만 기다리면 길이를 놓친다.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const read = () => setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) read();
    el.addEventListener('loadedmetadata', read);
    return () => el.removeEventListener('loadedmetadata', read);
  }, [src]);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) {
      setCircle(undefined);
      void el.play();
    } else el.pause();
  };

  const seek = (to: number) => {
    if (!video.current) return;
    video.current.currentTime = to;
    setTime(to);
    setCircle(undefined);
  };

  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return {
      x: clamp((e.clientX - box.left) / box.width),
      y: clamp((e.clientY - box.top) / box.height),
      aspect: box.height / box.width,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isOld) return;
    video.current?.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = point(e);
    setDragFrom({ x, y });
    setCircle({ x, y, r: TAP_RADIUS });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragFrom) return;
    const { x, y, aspect } = point(e);
    const distance = Math.hypot(x - dragFrom.x, (y - dragFrom.y) * aspect);
    if (distance > 0.02) setCircle({ ...dragFrom, r: Math.min(1, distance) });
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const line = text.trim();
    if (!line || notes.length >= MAX_REVISE_NOTES) return;
    setNotes([...notes, { time, text: line, ...(circle ? { circle } : {}) }]);
    setText('');
    setCircle(undefined);
  };

  const run = (action: () => Promise<{ error?: string }>, after: () => void) => {
    setError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result.error) setError(result.error);
      else after();
      onChanged();
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {versions.length > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {versions.map((v) => (
            <button
              key={v.n}
              type="button"
              aria-pressed={v.n === (viewing ?? latest)}
              onClick={() => {
                setViewing(v.n);
                setCircle(undefined);
              }}
              className={cn(
                'rounded-full border border-ink/20 px-3 py-1 text-xs font-semibold',
                v.n === (viewing ?? latest) && 'border-ink bg-ink text-paper',
              )}
            >
              v{v.n}
            </button>
          ))}
        </div>
      )}

      <div className="mx-auto flex w-full max-w-[min(100%,31vh)] flex-col gap-2">
        <div className="relative aspect-[9/16] overflow-hidden rounded-xl bg-black">
          <video
            key={src}
            ref={video}
            src={src}
            playsInline
            preload="auto"
            className="size-full"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onLoadedMetadata={(e) => {
              // 새 버전을 불러와도 보던 시각에서 이어 본다.
              const el = e.currentTarget;
              el.currentTime = Math.min(time, el.duration);
              setIsPlaying(false);
            }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          />
          <div
            data-testid="mark-layer"
            className={cn('absolute inset-0 touch-none', !isOld && 'cursor-crosshair')}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={() => setDragFrom(undefined)}
          >
            {circle && <Ring circle={circle} />}
            {!isPlaying &&
              !isOld &&
              notes.map(
                (n, i) =>
                  n.circle &&
                  Math.abs(n.time - time) < 0.3 && <Ring key={i} circle={n.circle} label={i + 1} />,
              )}
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button type="button" onClick={toggle} className="w-12 font-semibold">
            {isPlaying ? '멈춤' : '재생'}
          </button>
          <input
            type="range"
            aria-label="재생 위치"
            min={0}
            max={duration || 0}
            step={0.1}
            value={Math.min(time, duration)}
            onChange={(e) => seek(Number(e.target.value))}
            className="min-w-0 flex-1"
          />
          <span className="tabular-nums text-ink/60">
            {clock(time)} / {clock(duration)}
          </span>
        </div>
      </div>

      {isOld ? (
        <Card className="flex flex-col items-start gap-2 text-sm">
          <span>v{viewing} 를 보고 있어요. 고치려면 최신 버전(v{latest})으로 돌아가거나 이 버전으로 되돌리세요.</span>
          <Button
            type="button"
            disabled={isPending}
            onClick={() => run(() => restoreVersionAction(job.id, viewing), () => setViewing(undefined))}
          >
            v{viewing} 로 되돌리기
          </Button>
        </Card>
      ) : (
        <Card className="flex flex-col gap-3 text-sm">
          <p className="font-semibold">고칠 곳에 동그라미를 치고 한 줄로 적어 주세요</p>
          <form onSubmit={handleAdd} className="flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onFocus={() => video.current?.pause()}
              maxLength={MAX_NOTE_CHARS}
              placeholder="예: 글자 조금 키워 줘"
              aria-label="수정 요청"
              className="min-w-0 flex-1 rounded-lg border border-ink/15 bg-white px-3 py-2"
            />
            <Button type="submit" disabled={!text.trim() || notes.length >= MAX_REVISE_NOTES}>
              추가
            </Button>
          </form>
          {notes.length > 0 && (
            <>
              <ol className="flex flex-col gap-1">
                {notes.map((n, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <button type="button" onClick={() => seek(n.time)} className="flex-1 text-left">
                      <span className="mr-2 text-xs text-ink/50 tabular-nums">
                        {i + 1}. {clock(n.time)}
                      </span>
                      {n.text}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotes(notes.filter((_, j) => j !== i))}
                      className="text-xs text-ink/50 underline"
                    >
                      빼기
                    </button>
                  </li>
                ))}
              </ol>
              <Button
                type="button"
                disabled={isPending}
                onClick={() =>
                  run(
                    () => reviseVideoAction(job.id, notes),
                    () => {
                      setNotes([]);
                      setViewing(undefined);
                    },
                  )
                }
              >
                {notes.length}건 반영하기
              </Button>
            </>
          )}
        </Card>
      )}

      {(error || job.reviseError) && (
        <p role="alert" className="whitespace-pre-wrap text-sm text-red-700">
          {error ?? job.reviseError}
        </p>
      )}

      {shown && (shown.results.length > 0 || shown.restoredFrom !== undefined) && (
        <Card className="flex flex-col gap-2 text-sm">
          <p className="font-semibold">v{shown.n} 에서 바뀐 것</p>
          {shown.restoredFrom !== undefined && <p>v{shown.restoredFrom} 로 되돌렸어요.</p>}
          {shown.results.map((r, i) => (
            <p key={i}>
              <span className={cn('mr-2 text-xs font-bold', r.applied ? 'text-green-700' : 'text-amber-700')}>
                {r.applied ? '✓ 반영' : '반영 안 됨'}
              </span>
              <span className="mr-2 text-xs text-ink/50 tabular-nums">{clock(r.time)}</span>
              {r.text}
              <span className="block text-xs text-ink/60">{r.message}</span>
            </p>
          ))}
        </Card>
      )}
    </div>
  );
}
