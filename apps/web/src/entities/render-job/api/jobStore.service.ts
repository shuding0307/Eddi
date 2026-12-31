import { cp, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { PlanView, RenderJob, ReviewState } from '../model/types';
import { dataDir, jobDir, jobFile, planFile, referencesDir, reviewFile, scriptFile, transcriptsFile } from './paths';

const clipsDir = (id: string) => join(jobDir(id), 'clips');

const ID_PATTERN = /^[0-9a-f-]{36}$/;

export const isJobId = (id: string) => ID_PATTERN.test(id);

/** 작업 저장소. `next/*` 를 import 하지 않아 나중에 DB 구현으로 바꿔 끼울 수 있다. */
export async function createJob(
  input: Pick<
    RenderJob,
    | 'type'
    | 'projectId'
    | 'autoProceed'
    | 'description'
    | 'productName'
    | 'cta'
    | 'hookText'
    | 'clipNames'
    | 'referenceNames'
    | 'durationSec'
    | 'speedUp'
    | 'autoRotate'
    | 'captionPosition'
    | 'captionFont'
    | 'prompt'
    | 'script'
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

export async function listJobs(limit = 20, projectId?: string): Promise<RenderJob[]> {
  let ids: string[];
  try {
    ids = await readdir(`${dataDir()}/jobs`);
  } catch {
    return [];
  }
  const jobs = await Promise.all(ids.map((id) => readJob(id)));
  return jobs
    .filter((j): j is RenderJob => Boolean(j) && (projectId === undefined || j?.projectId === projectId))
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

/** 업로드된 클립 파일 이름. 1부터 센 순번으로 찾는다 (계획 안의 `clip1` 이 `01.mp4`). */
export async function clipNameAt(id: string, n: number): Promise<string | undefined> {
  try {
    return (await readdir(clipsDir(id))).sort()[n - 1];
  } catch {
    return undefined;
  }
}

/** 편집 계획 단계가 남긴 반복 테이크 검토 파일. 없으면 undefined. */
export async function readReview(id: string): Promise<ReviewState | undefined> {
  if (!isJobId(id)) return undefined;
  try {
    return JSON.parse(await readFile(reviewFile(id), 'utf8')) as ReviewState;
  } catch {
    return undefined;
  }
}

/** 올린 참고 이미지 경로(순번 순). 없으면 빈 배열. */
export async function listReferencePaths(id: string): Promise<string[]> {
  try {
    return (await readdir(referencesDir(id))).sort().map((n) => join(referencesDir(id), n));
  } catch {
    return [];
  }
}

/** 다시 편집할 때 원본 작업의 참고 이미지를 새 작업 폴더로 복사한다. */
export async function copyReferences(fromId: string, toId: string): Promise<string[]> {
  if ((await listReferencePaths(fromId)).length === 0) return [];
  await cp(referencesDir(fromId), referencesDir(toId), { recursive: true });
  return listReferencePaths(toId);
}

/** 참고 이미지를 작업 폴더에 순번 이름으로 저장한다(파일명은 사용자 입력이라 확장자만 쓴다). */
export async function saveReferences(jobId: string, files: File[]): Promise<string[]> {
  if (files.length === 0) return [];
  const dir = referencesDir(jobId);
  await mkdir(dir, { recursive: true });
  const paths: string[] = [];
  for (const [i, file] of files.entries()) {
    const ext = /\.[A-Za-z0-9]{1,5}$/.exec(file.name)?.[0].toLowerCase() ?? '.jpg';
    const path = join(dir, `${String(i + 1).padStart(2, '0')}${ext}`);
    await writeFile(path, Buffer.from(await file.arrayBuffer()));
    paths.push(path);
  }
  return paths;
}

/** 대본을 작업 폴더에 파일로 저장한다. 길이 제한이 없어 명령줄 인자 대신 파일로 CLI 에 넘기기 위해서다. */
export async function saveScript(jobId: string, script: string): Promise<void> {
  await mkdir(jobDir(jobId), { recursive: true });
  await writeFile(scriptFile(jobId), script);
}

interface PlanFile {
  timeline: { clipId: string; start: number; end: number; speed?: number }[];
  captions: { start: number; end: number; text: string }[];
}

interface TranscriptFile {
  clipId: string;
  words: { text: string; start: number; end: number }[];
}

/**
 * 확인 화면에 보여 줄 편집 계획(컷 구간과 자막). core 가 저장한 계획 파일을 읽고,
 * 구간마다 그 안에서 한 말을 음성 인식 결과에서 붙인다. 계획이 아직 없으면 undefined.
 */
export async function readPlanView(id: string): Promise<PlanView | undefined> {
  if (!isJobId(id)) return undefined;
  let plan: PlanFile;
  try {
    plan = JSON.parse(await readFile(planFile(id), 'utf8')) as PlanFile;
  } catch {
    return undefined;
  }
  let transcripts: TranscriptFile[] = [];
  try {
    transcripts = JSON.parse(await readFile(transcriptsFile(id), 'utf8')) as TranscriptFile[];
  } catch {
    // 음성 인식 결과가 없으면(말 없는 클립) 구간에 문구 없이 보여 준다.
  }
  const words = new Map(transcripts.map((t) => [t.clipId, t.words]));
  return {
    segments: plan.timeline.map((seg, index) => ({
      index,
      ...seg,
      text: (words.get(seg.clipId) ?? [])
        .filter((w) => w.start >= seg.start - 0.05 && w.end <= seg.end + 0.05)
        .map((w) => w.text)
        .join(' '),
    })),
    captions: plan.captions.map((c, index) => ({ index, ...c })),
  };
}
