import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { parseCliLine } from '../model/parseCliOutput';
import type { RenderJob } from '../model/types';
import { readJob, updateJob } from './jobStore.service';
import { outputFile, repoRoot } from './paths';

/**
 * `packages/core` 의 CLI 를 자식 프로세스로 돌려 작업을 처리한다. 기다리지 않고 바로 돌아온다.
 * 컨테이너 워커와 작업 큐가 생기면 이 파일만 바꾼다(작업 상태는 그대로 `job.json`/DB 로 전달).
 *
 * 편집은 두 단계다. `plan`(분석 + 컷 편집 계획)이 끝났을 때 같은 말을 반복한 곳이 있으면 `review` 상태로 멈추고,
 * 사람이 고른 뒤(`confirmReview`) 또는 반복이 없으면 바로 `render`(컷 편집 + 자막 합성)로 넘어간다.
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

const fail = (jobId: string, error: string) =>
  enqueue(jobId, () => updateJob(jobId, { status: 'failed', error, finishedAt: new Date().toISOString() }));

/** CLI 하위 명령 하나를 실행한다. 출력 줄은 작업 상태에 반영하고, 끝나면 `onExit` 를 부른다. */
function runCli(jobId: string, command: string, args: string[], onExit: (code: number | null) => void): void {
  const root = repoRoot();
  const child = spawn(
    process.execPath,
    [join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(root, 'packages', 'core', 'src', 'cli.ts'), command, ...args],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  createInterface({ input: child.stdout }).on('line', (line) => {
    const parsed = parseCliLine(line);
    if (!parsed) return;
    const { note, ...patch } = parsed;
    if (note) {
      void enqueue(jobId, async () =>
        updateJob(jobId, { notes: [...((await readJob(jobId))?.notes ?? []), note] }),
      );
    }
    if (Object.keys(patch).length > 0) void enqueue(jobId, () => updateJob(jobId, patch));
  });

  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });

  child.on('error', (err) => void fail(jobId, err.message));
  child.on('close', (code) => {
    // 출력 줄 처리가 모두 끝난 뒤에 다음 단계를 정한다.
    void enqueue(jobId, async () => {
      if (code === 0) onExit(code);
      else await fail(jobId, stderr.trim() || `종료 코드 ${code}`);
    });
  });
}

/**
 * 컷 편집(배속 포함) + 자막·카드 합성. 저장된 계획을 읽으므로 자막 위치만 바꿔 다시 돌릴 수도 있다.
 * 돌아오는 Promise 는 `running` 상태가 기록된 뒤에 끝난다(화면이 곧바로 새 상태를 읽도록).
 */
function render(job: RenderJob): Promise<unknown> {
  const started = enqueue(job.id, () =>
    updateJob(job.id, { status: 'running', step: 'edit', finishedAt: undefined, error: undefined }),
  );
  runCli(
    job.id,
    'render',
    ['-o', outputFile(job.id), '--caption-position', job.captionPosition, '--font', job.captionFont],
    () => void enqueue(job.id, () => updateJob(job.id, { status: 'done', finishedAt: new Date().toISOString() })),
  );
  return started;
}

/** 분석 → 컷 편집 계획. 반복 테이크가 있으면 검토를 기다리고, 없으면 이어서 렌더한다. */
export function startRenderJob(job: RenderJob, clipPaths: string[]): void {
  const args = [
    '--type', job.type,
    '--desc', job.description,
    '-o', outputFile(job.id),
    '--duration', String(job.durationSec),
    '--speed', job.speedUp ? 'auto' : 'off',
    '--caption-position', job.captionPosition,
    '--font', job.captionFont,
  ];
  if (!job.autoRotate) args.push('--no-auto-rotate');
  if (job.productName) args.push('--product', job.productName);
  if (job.cta) args.push('--cta', job.cta);
  if (job.hookText) args.push('--hook', job.hookText);
  if (job.prompt) args.push('--prompt', job.prompt);
  args.push(...clipPaths);

  void enqueue(job.id, () => updateJob(job.id, { status: 'running' }));
  runCli(job.id, 'plan', args, () => {
    void (async () => {
      const fresh = await readJob(job.id);
      if (fresh && (fresh.reviewCount ?? 0) > 0) {
        await updateJob(job.id, { status: 'review', step: undefined });
      } else {
        void render(job);
      }
    })();
  });
}

/** 사람이 고른 테이크(묶음 id → 후보 번호)를 계획에 반영하고 렌더를 이어간다. */
export async function confirmReview(job: RenderJob, choices: Record<string, number>): Promise<void> {
  const started = enqueue(job.id, () => updateJob(job.id, { status: 'running', step: 'plan' }));
  runCli(job.id, 'review', ['-o', outputFile(job.id), '--choices', JSON.stringify(choices)], () => void render(job));
  await started;
}

/** 저장된 계획으로 렌더만 다시 한다(자막 위치 변경 등). 분석·AI 호출은 없다. */
export async function rerenderJob(job: RenderJob): Promise<void> {
  await render(job);
}
