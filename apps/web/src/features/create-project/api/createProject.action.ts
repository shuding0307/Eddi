'use server';

import { redirect } from 'next/navigation';

import { createProject } from '@/entities/project/server';

import { createProjectSchema, readCreateProjectForm } from '../model/createProjectSchema';

export interface CreateProjectState {
  fieldErrors?: Partial<Record<'name' | 'type' | 'guidelines', string>>;
  message?: string;
}

/** 검증 → 프로젝트 생성 → 프로젝트 화면으로 이동. */
export async function createProjectAction(_prev: CreateProjectState, form: FormData): Promise<CreateProjectState> {
  const parsed = createProjectSchema.safeParse(readCreateProjectForm(form));
  if (!parsed.success) {
    const fieldErrors: NonNullable<CreateProjectState['fieldErrors']> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0]);
      if (key === 'name' || key === 'type' || key === 'guidelines') fieldErrors[key] ??= issue.message;
    }
    return { fieldErrors };
  }

  let id: string;
  try {
    id = (await createProject(parsed.data)).id;
  } catch (err) {
    console.error(err);
    return { message: '프로젝트를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.' };
  }
  redirect(`/projects/${id}`);
}
