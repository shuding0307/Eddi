import { cp, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { RenderJob } from '../model/types';
import { dataDir, jobDir, jobFile } from './paths';

const clipsDir = (id: string) => join(jobDir(id), 'clips');

const ID_PATTERN = /^[0-9a-f-]{36}$/;

export const isJobId = (id: string) => ID_PATTERN.test(id);

/** 작업 저장소. `next/*` 를 import 하지 않아 나중에 DB 구현으로 바꿔 끼울 수 있다. */
export async function createJob(
  input: Pick<
    RenderJob,
    | 'type'
    | 'description'
    | 'productName'
    | 'cta'
    | 'clipNames'
    | 'durationSec'
    | 'speedUp'
    | 'autoRotate'
    | 'retryOf'
  >,
): Promise<RenderJob> {
  const job: RenderJob = {
    ...input,
    id: randomUUID(),
    status: 'queued',
    createdAt: new Date().toISOString(),
  };
  await mkdir(jobDir(job.id), { recursive: true });
  await writeFile(jobFile(job.id), JSON.stringify(job, null, 2));
  return job;
}

export async function readJob(id: string): Promise<RenderJob | undefined> {
  if (!isJobId(id)) return undefined;
  try {
    return JSON.parse(await readFile(jobFile(id), 'utf8')) as RenderJob;
  } catch {
    return undefined;
  }
}

export async function updateJob(id: string, patch: Partial<RenderJob>): Promise<RenderJob> {
  const current = await readJob(id);
  if (!current) throw new Error(`job not found: ${id}`);
  const next = { ...current, ...patch };
  // 읽는 쪽이 쓰다 만 파일을 보지 않도록 임시 파일에 쓰고 바꿔 끼운다.
  const tmp = `${jobFile(id)}.tmp`;
  await writeFile(tmp, JSON.stringify(next, null, 2));
  await rename(tmp, jobFile(id));
  return next;
}

export async function listJobs(limit = 20): Promise<RenderJob[]> {
  let ids: string[];
  try {
    ids = await readdir(`${dataDir()}/jobs`);
  } catch {
    return [];
  }
  const jobs = await Promise.all(ids.map((id) => readJob(id)));
  return jobs
    .filter((j): j is RenderJob => Boolean(j))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

/** 업로드된 클립 경로를 올린 순서(파일명 순번)대로 돌려준다. */
export async function listClipPaths(id: string): Promise<string[]> {
  const names = await readdir(clipsDir(id));
  return names.sort().map((n) => join(clipsDir(id), n));
}

/** 다시 편집할 때 원본 작업의 클립을 새 작업 폴더로 복사한다. */
export async function copyClips(fromId: string, toId: string): Promise<string[]> {
  await mkdir(jobDir(toId), { recursive: true });
  await cp(clipsDir(fromId), clipsDir(toId), { recursive: true });
  return listClipPaths(toId);
}
