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
 */
export function startRenderJob(job: RenderJob, clipPaths: string[]): void {
  const root = repoRoot();
  const args = [
    join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    join(root, 'packages', 'core', 'src', 'cli.ts'),
    'run',
    '--type', job.type,
    '--desc', job.description,
    '-o', outputFile(job.id),
    '--duration', String(job.durationSec),
    '--speed', job.speedUp ? 'auto' : 'off',
  ];
  if (!job.autoRotate) args.push('--no-auto-rotate');
  if (job.productName) args.push('--product', job.productName);
  if (job.cta) args.push('--cta', job.cta);
  args.push(...clipPaths);

  const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

  // 상태 갱신이 겹쳐도 순서대로 쓰이도록 한 줄씩 직렬화한다.
  let chain: Promise<unknown> = updateJob(job.id, { status: 'running' });
  const enqueue = (patch: Partial<RenderJob>) => {
    chain = chain.then(() => updateJob(job.id, patch)).catch((err) => console.error(err));
  };

  createInterface({ input: child.stdout }).on('line', (line) => {
    const parsed = parseCliLine(line);
    if (!parsed) return;
    const { note, ...patch } = parsed;
    if (note) {
      chain = chain
        .then(async () => updateJob(job.id, { notes: [...((await readJob(job.id))?.notes ?? []), note] }))
        .catch((err) => console.error(err));
    }
    if (Object.keys(patch).length > 0) enqueue(patch);
  });

  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });

  child.on('error', (err) => enqueue({ status: 'failed', error: err.message, finishedAt: new Date().toISOString() }));
  child.on('close', (code) => {
    const finishedAt = new Date().toISOString();
    if (code === 0) enqueue({ status: 'done', finishedAt });
    else enqueue({ status: 'failed', error: stderr.trim() || `종료 코드 ${code}`, finishedAt });
  });
}
