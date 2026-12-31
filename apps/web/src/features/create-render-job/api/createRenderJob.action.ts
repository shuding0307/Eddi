'use server';

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { redirect } from 'next/navigation';

import { getProject } from '@/entities/project/server';
import { createJob, jobDir, saveReferences, saveScript, startRenderJob, updateJob } from '@/entities/render-job/server';

import { createRenderJobSchema, readCreateRenderJobForm } from '../model/createRenderJobSchema';

export interface CreateRenderJobState {
  fieldErrors?: Partial<Record<'type' | 'description' | 'clips' | 'durationSec' | 'references' | 'hookText', string>>;
  message?: string;
}

/** 검증 → 클립 저장 → 작업 생성 → 백그라운드 편집 시작. 성공하면 작업 화면으로 이동한다. */
export async function createRenderJobAction(
  _prev: CreateRenderJobState,
  form: FormData,
): Promise<CreateRenderJobState> {
  const parsed = createRenderJobSchema.safeParse(readCreateRenderJobForm(form));
  if (!parsed.success) {
    const fieldErrors: NonNullable<CreateRenderJobState['fieldErrors']> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0]) as keyof typeof fieldErrors;
      if (
        key === 'type' ||
        key === 'description' ||
        key === 'clips' ||
        key === 'durationSec' ||
        key === 'references' ||
        key === 'hookText'
      ) {
        fieldErrors[key] ??= issue.message;
      }
    }
    return { fieldErrors };
  }

  const { clips, references, ...rest } = parsed.data;
  if (rest.projectId && !(await getProject(rest.projectId))) {
    return { message: '프로젝트를 찾을 수 없어요. 프로젝트를 다시 선택해 주세요.' };
  }
  const job = await createJob({
    ...rest,
    clipNames: clips.map((c) => c.name),
    ...(references.length > 0 ? { referenceNames: references.map((r) => r.name) } : {}),
  });

  const dir = join(jobDir(job.id), 'clips');
  await mkdir(dir, { recursive: true });
  const paths: string[] = [];
  for (const [i, clip] of clips.entries()) {
    // 파일명은 사용자 입력이므로 순번과 확장자만 쓴다.
    const ext = /\.[A-Za-z0-9]{1,5}$/.exec(clip.name)?.[0].toLowerCase() ?? '.mp4';
    const path = join(dir, `${String(i + 1).padStart(2, '0')}${ext}`);
    await writeFile(path, Buffer.from(await clip.arrayBuffer()));
    paths.push(path);
  }

  const referencePaths = await saveReferences(job.id, references);
  if (job.script) await saveScript(job.id, job.script);

  try {
    startRenderJob(job, paths, referencePaths);
  } catch (err) {
    await updateJob(job.id, { status: 'failed', error: err instanceof Error ? err.message : String(err) });
  }
  redirect(`/jobs/${job.id}`);
}
