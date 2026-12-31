import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

import { parseCliLine } from '../model/parseCliOutput';
import {
  type JobVersion,
  type RenderJob,
  type ReviseNote,
  type ReviseResult,
  isReviewStatus,
} from '../model/types';
import { readJob, updateJob } from './jobStore.service';
import { notesFile, outputFile, projectDir, repoRoot, revisionFile, scriptFile } from './paths';
import { restoreVersionFiles, saveVersionFiles } from './versionStore.service';

/**
 * `packages/core` 의 CLI 를 자식 프로세스로 돌려 작업을 처리한다. 기다리지 않고 바로 돌아온다.
 * 컨테이너 워커와 작업 큐가 생기면 이 파일만 바꾼다(작업 상태는 그대로 `job.json`/DB 로 전달).
 *
 * 편집은 단계마다 사람이 확인한다(docs/plan.md 5-1절).
 *   plan(분석 + 편집 계획) → [review: 반복 테이크 선택] → cut(자막 없는 컷 편집본) → [review-cuts: 구간 지우기·순서]
 *   → render(자막 합성) → [review-captions: 자막 문구 수정] → done
 * `autoProceed` 이면 사람을 기다리지 않고 plan → render(컷 편집 + 자막 합성) → done 으로 끝까지 간다.
 */

/** 상태 갱신이 겹쳐도 작업별로 순서대로 쓰이도록 직렬화한다. */
const chains = new Map<string, Promise<unknown>>();
function enqueue<T>(jobId: string, task: () => Promise<T>): Promise<T | undefined> {
  const next = (chains.get(jobId) ?? Promise.resolve())
    .then(task)
    .catch((err) => {
      console.error(err);
      return undefined;
    });
  chains.set(jobId, next);
  return next;
}

/** 실행 중인 자식 프로세스. 개발 서버가 모듈을 다시 불러와도 취소할 수 있게 globalThis 에 둔다. */
const g = globalThis as typeof globalThis & { __eddiProcs?: Map<string, ChildProcess> };
const procs = (g.__eddiProcs ??= new Map<string, ChildProcess>());
/** 수정 반영을 취소해 끝낸 프로세스. 작업이 `canceled` 가 아니어도 그 출력·종료를 무시한다. */
const stopped = new WeakSet<ChildProcess>();

/** 취소된 작업은 늦게 도착한 출력·종료 처리가 상태를 되돌리지 못하게 막는다. */
async function patch(jobId: string, changes: Partial<RenderJob>): Promise<RenderJob | undefined> {
  const current = await readJob(jobId);
  if (!current || current.status === 'canceled') return undefined;
  return updateJob(jobId, changes);
}

const fail = (jobId: string, error: string) =>
  enqueue(jobId, () => patch(jobId, { status: 'failed', error, finishedAt: new Date().toISOString() }));

const isCanceled = async (jobId: string) => (await readJob(jobId))?.status === 'canceled';

/** CLI 하위 명령 하나를 실행한다. 출력 줄은 작업 상태에 반영하고, 끝나면 `onExit` 를 부른다. */
function runCli(
  jobId: string,
  command: string,
  args: string[],
  onExit: (code: number | null) => void,
  onFail: (error: string) => unknown = (error) => fail(jobId, error),
): void {
  const root = repoRoot();
  const child = spawn(
    process.execPath,
    [join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(root, 'packages', 'core', 'src', 'cli.ts'), command, ...args],
    // 새 프로세스 그룹으로 띄워, 취소할 때 FFmpeg 같은 손자 프로세스까지 함께 끝낸다.
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  procs.set(jobId, child);

  createInterface({ input: child.stdout }).on('line', (line) => {
    if (stopped.has(child)) return;
    const parsed = parseCliLine(line);
    if (!parsed) return;
    const { note, ...changes } = parsed;
    if (note) {
      void enqueue(jobId, async () => patch(jobId, { notes: [...((await readJob(jobId))?.notes ?? []), note] }));
    }
    if (Object.keys(changes).length > 0) void enqueue(jobId, () => patch(jobId, changes));
  });

  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });

  child.on('error', (err) => void onFail(err.message));
  child.on('close', (code) => {
    if (procs.get(jobId) === child) procs.delete(jobId);
    // 출력 줄 처리가 모두 끝난 뒤에 다음 단계를 정한다. 취소된 작업은 아무것도 이어가지 않는다.
    void enqueue(jobId, async () => {
      if (stopped.has(child) || (await isCanceled(jobId))) return;
      if (code === 0) onExit(code);
      // onFail 은 스스로 작업 순서(enqueue)를 잡으므로 여기서 기다리지 않는다.
      else void onFail(stderr.trim() || `종료 코드 ${code}`);
    });
  });
}

/** 이전 작업(`autoProceed` 없음)은 단계 확인이 없던 때 만들어졌으므로 자동 진행으로 본다. */
const isAuto = (job: RenderJob) => job.autoProceed !== false;

interface RenderOptions {
  /** 컷 확인에서 만든 자막 없는 영상을 다시 만들지 않고 자막 합성만 한다 */
  reuseBase?: boolean;
  /** 끝나면 `done` 대신 `review-captions` 에서 사람의 확인을 기다린다 */
  review?: boolean;
  /** 렌더가 끝난 뒤 `done` 으로 바꾸기 전에 덧붙일 변경 */
  onDone?: () => Promise<Partial<RenderJob>>;
  onFail?: (error: string) => unknown;
}

/**
 * 컷 편집(배속 포함) + 자막·카드 합성. 저장된 계획을 읽으므로 자막 위치만 바꿔 다시 돌릴 수도 있다.
 * 돌아오는 Promise 는 `running` 상태가 기록된 뒤에 끝난다(화면이 곧바로 새 상태를 읽도록).
 */
function render(job: RenderJob, { reuseBase = false, review = false, onDone, onFail }: RenderOptions = {}): Promise<unknown> {
  const started = enqueue(job.id, () =>
    patch(job.id, {
      status: 'running',
      step: reuseBase ? 'compose' : 'edit',
      finishedAt: undefined,
      error: undefined,
    }),
  );
  runCli(
    job.id,
    'render',
    [
      '-o', outputFile(job.id),
      '--caption-position', job.captionPosition,
      '--font', job.captionFont,
      ...(reuseBase ? ['--reuse-base'] : []),
    ],
    () =>
      void enqueue(job.id, async () =>
        patch(job.id, {
          ...(await onDone?.()),
          status: review ? 'review-captions' : 'done',
          step: undefined,
          finishedAt: new Date().toISOString(),
        }),
      ),
    onFail,
  );
  return started;
}

/** 컷 확인용: 자막 없는 컷 편집본만 만들고 `review-cuts` 에서 멈춘다. */
function cut(job: RenderJob): Promise<unknown> {
  const started = enqueue(job.id, () => patch(job.id, { status: 'running', step: 'edit', error: undefined }));
  runCli(
    job.id,
    'cut',
    ['-o', outputFile(job.id)],
    () => void enqueue(job.id, () => patch(job.id, { status: 'review-cuts', step: undefined })),
  );
  return started;
}

/** 반복 테이크 확인이 끝났거나 필요 없을 때 다음 단계로. 자동 진행이면 끝까지, 아니면 컷 확인까지. */
function proceed(job: RenderJob): void {
  void (isAuto(job) ? render(job) : cut(job));
}

/** 분석 → 컷 편집 계획. 반복 테이크가 있으면 검토를 기다리고, 없으면 이어서 렌더한다. */
export function startRenderJob(job: RenderJob, clipPaths: string[], referencePaths: string[] = []): void {
  const args = [
    '--type', job.type,
    '--desc', job.description,
    '-o', outputFile(job.id),
    '--duration', String(job.durationSec),
    '--speed', job.speedUp ? 'auto' : 'off',
    '--caption-position', job.captionPosition,
    '--font', job.captionFont,
  ];
  // 프로젝트의 편집 가이드·레퍼런스 요약을 편집 계획에 쓴다. 위에서 직접 넘긴 옵션이 프로젝트 기본값보다 우선한다.
  if (job.projectId) args.push('--project', projectDir(job.projectId));
  if (!job.autoRotate) args.push('--no-auto-rotate');
  if (job.productName) args.push('--product', job.productName);
  if (job.cta) args.push('--cta', job.cta);
  if (job.hookText) args.push('--hook', job.hookText);
  if (job.prompt) args.push('--prompt', job.prompt);
  if (job.script) args.push('--script-file', scriptFile(job.id));
  for (const path of referencePaths) args.push('--reference', path);
  args.push(...clipPaths);

  void enqueue(job.id, () => patch(job.id, { status: 'running' }));
  runCli(job.id, 'plan', args, () => {
    void (async () => {
      const fresh = await readJob(job.id);
      if (fresh && (fresh.reviewCount ?? 0) > 0 && !isAuto(job)) {
        await patch(job.id, { status: 'review', step: undefined });
      } else {
        proceed(job);
      }
    })();
  });
}

/** 사람이 고른 테이크(묶음 id → 후보 번호)를 계획에 반영하고 렌더를 이어간다. */
export async function confirmReview(job: RenderJob, choices: Record<string, number>): Promise<void> {
  const started = enqueue(job.id, () => patch(job.id, { status: 'running', step: 'plan' }));
  runCli(job.id, 'review', ['-o', outputFile(job.id), '--choices', JSON.stringify(choices)], () => proceed(job));
  await started;
}

/** 저장된 계획으로 렌더만 다시 한다(자막 위치 변경 등). 분석·AI 호출은 없다. */
export async function rerenderJob(job: RenderJob): Promise<void> {
  // 컷은 그대로이므로 자막 없는 영상이 남아 있으면 재사용한다. 자막 확인 중이었다면 그 단계로 돌아간다.
  await render(job, { reuseBase: true, review: job.status === 'review-captions' });
}

/**
 * 컷 확인에서 고친 결과를 반영한다. `order` 는 남길 구간 번호를 영상 순서대로 적은 것(빠진 번호는 지운 구간).
 * 계획과 자막을 고치고 자막 없는 컷 편집본을 다시 만들어 `review-cuts` 로 돌아온다.
 */
export async function editCuts(job: RenderJob, order: number[]): Promise<void> {
  const started = enqueue(job.id, () => patch(job.id, { status: 'running', step: 'edit', error: undefined }));
  runCli(job.id, 'cuts', ['-o', outputFile(job.id), '--order', JSON.stringify(order)], () => void cut(job));
  await started;
}

/** 컷을 확정하고 자막 합성으로 넘어간다. 끝나면 `review-captions` 에서 멈춘다. */
export async function approveCuts(job: RenderJob): Promise<void> {
  await render(job, { reuseBase: true, review: true });
}

export interface CaptionTextEdit {
  index: number;
  text?: string;
  remove?: boolean;
}

/** 자막 확인에서 고친 문구를 계획에 반영하고 자막을 다시 입힌다. 끝나면 `review-captions` 로 돌아온다. */
export async function editCaptionTexts(job: RenderJob, edits: CaptionTextEdit[]): Promise<void> {
  const started = enqueue(job.id, () => patch(job.id, { status: 'running', step: 'compose', error: undefined }));
  runCli(
    job.id,
    'captions',
    ['-o', outputFile(job.id), '--edits', JSON.stringify(edits)],
    () => void render(job, { reuseBase: true, review: true }),
  );
  await started;
}

/** 자막 확인을 끝내고 완성한다. */
export async function approveCaptions(jobId: string): Promise<void> {
  await enqueue(jobId, () => patch(jobId, { status: 'done', finishedAt: new Date().toISOString() }));
}

const now = () => new Date().toISOString();

/** 새 버전을 만들지 못했거나 취소했을 때 직전 버전의 영상·계획으로 되돌리고 `done` 으로 둔다. */
async function rollback(jobId: string, reviseError?: string): Promise<void> {
  const job = await readJob(jobId);
  const last = job?.versions?.at(-1);
  if (!job?.revising || !last) return;
  const restored = await restoreVersionFiles(jobId, last.n);
  await updateJob(jobId, {
    ...restored,
    status: 'done',
    step: undefined,
    revising: false,
    reviseError,
    finishedAt: now(),
  });
}

interface RevisionFile {
  results: ReviseResult[];
  changed: boolean;
  timelineChanged: boolean;
  captionPosition: RenderJob['captionPosition'];
  captionFont: RenderJob['captionFont'];
}

/**
 * 완성 영상에 표시한 수정 요청을 반영해 새 버전을 만든다. AI 가 편집 계획을 고친 뒤(`revise`) 다시 렌더한다.
 * 실패하면 직전 버전이 그대로 남는다. 완료 상태가 아니면 false.
 */
export async function reviseJob(jobId: string, notes: ReviseNote[]): Promise<boolean> {
  // 확인과 상태 변경을 한 번에 해 두 번 눌러도 한 번만 돈다.
  const job = await enqueue(jobId, async () => {
    const current = await readJob(jobId);
    if (!current || current.status !== 'done') return undefined;
    const versions: JobVersion[] = current.versions ?? [
      { n: 1, createdAt: current.finishedAt ?? current.createdAt, results: [] },
    ];
    // 버전을 만든 뒤 서체·위치를 바꿨을 수 있으므로 지금 상태를 마지막 버전에 다시 남긴다.
    await saveVersionFiles(jobId, versions.at(-1)!.n);
    await writeFile(notesFile(jobId), JSON.stringify(notes));
    return updateJob(jobId, {
      versions,
      revising: true,
      reviseError: undefined,
      status: 'running',
      step: 'plan',
      error: undefined,
    });
  });
  if (!job) return false;

  const onFail = (error: string) => {
    console.error(error);
    return enqueue(jobId, () => rollback(jobId, '수정을 반영하지 못했어요. 잠시 뒤 다시 시도해 주세요'));
  };

  const addVersion = async (revision: RevisionFile): Promise<Partial<RenderJob>> => {
    const versions = (await readJob(jobId))!.versions!;
    const n = versions.at(-1)!.n + 1;
    await saveVersionFiles(jobId, n);
    return { versions: [...versions, { n, createdAt: now(), results: revision.results }], revising: false };
  };

  runCli(
    jobId,
    'revise',
    ['-o', outputFile(jobId), '--notes', await readFile(notesFile(jobId), 'utf8')],
    () =>
      void (async () => {
        const revision = JSON.parse(await readFile(revisionFile(jobId), 'utf8')) as RevisionFile;
        if (!revision.changed) {
          const reasons = revision.results.map((r) => `"${r.text}": ${r.message}`).join('\n');
          await enqueue(jobId, () => rollback(jobId, reasons));
          return;
        }
        const { captionPosition, captionFont } = revision;
        const next = await enqueue(jobId, () => patch(jobId, { captionPosition, captionFont }));
        if (!next?.revising) return;
        await render(next, {
          reuseBase: !revision.timelineChanged,
          onDone: () => addVersion(revision),
          onFail,
        });
      })().catch((err: unknown) => onFail(String(err))),
    onFail,
  );
  return true;
}

/** 이전 버전의 영상·계획으로 되돌린다. 이력은 남기고 새 버전으로 쌓는다. */
export async function restoreVersion(jobId: string, n: number): Promise<boolean> {
  const done = await enqueue(jobId, async () => {
    const job = await readJob(jobId);
    const versions = job?.versions;
    if (!job || job.status !== 'done' || !versions?.some((v) => v.n === n)) return false;
    const next = versions.at(-1)!.n + 1;
    if (n === next - 1) return false;
    await saveVersionFiles(jobId, next - 1);
    const restored = await restoreVersionFiles(jobId, n);
    await saveVersionFiles(jobId, next);
    await updateJob(jobId, {
      ...restored,
      versions: [...versions, { n: next, createdAt: now(), results: [], restoredFrom: n }],
      reviseError: undefined,
      finishedAt: now(),
    });
    return true;
  });
  return done ?? false;
}

/**
 * 대기·편집 중이거나 검토를 기다리는 작업을 취소한다. 상태를 먼저 `canceled` 로 바꿔 두고 실행 중인 프로세스를 끝내므로,
 * 늦게 도착한 출력이나 종료 처리가 상태를 되돌리지 못한다. 취소할 수 없는 상태면 false.
 */
export async function cancelRenderJob(jobId: string): Promise<boolean> {
  const canceled = await enqueue(jobId, async () => {
    const job = await readJob(jobId);
    if (!job || (job.status !== 'queued' && job.status !== 'running' && !isReviewStatus(job.status))) return false;
    const running = procs.get(jobId);
    // 수정 반영 중의 취소는 작업을 버리지 않고 직전 버전으로 돌아간다.
    if (job.revising) {
      if (running) stopped.add(running);
      await rollback(jobId);
    } else {
      await updateJob(jobId, { status: 'canceled', step: undefined, finishedAt: new Date().toISOString() });
    }
    return true;
  });
  if (!canceled) return false;

  const child = procs.get(jobId);
  if (child?.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
  return true;
}
