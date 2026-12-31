import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { repoRoot } from '@/shared/server';

import { projectGuideFileSchema } from '../model/projectSchema';
import type { Project } from '../model/types';
import { projectDir, projectGuideFile, projectMetaFile, projectsRoot } from './paths';

const run = promisify(execFile);

const ID_PATTERN = /^[0-9a-f-]{36}$/;

export const isProjectId = (id: string) => ID_PATTERN.test(id);

export interface CreateProjectInput {
  name: string;
  type: Project['type'];
  guidelines: string;
}

/**
 * 프로젝트를 만든다. 편집 가이드 파일(`project.json`)은 core CLI 의 `project init` 이 만들어
 * 스키마가 core 와 어긋나지 않게 한다. `next/*` 를 import 하지 않아 DB 구현으로 바꿔 끼울 수 있다.
 */
export async function createProject(input: CreateProjectInput): Promise<Project> {
  const id = randomUUID();
  const dir = projectDir(id);
  await mkdir(projectsRoot(), { recursive: true });
  const root = repoRoot();
  try {
    await run(
      process.execPath,
      [
        join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
        join(root, 'packages', 'core', 'src', 'cli.ts'),
        'project',
        'init',
        dir,
        '--name',
        input.name,
        '--type',
        input.type,
        ...(input.guidelines ? ['--guide', input.guidelines] : []),
      ],
      { cwd: root },
    );
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  const createdAt = new Date().toISOString();
  await writeFile(projectMetaFile(id), JSON.stringify({ createdAt }));
  const project = await readProject(id);
  if (!project) throw new Error(`project not created: ${id}`);
  return project;
}

export async function readProject(id: string): Promise<Project | undefined> {
  if (!isProjectId(id)) return undefined;
  try {
    const guide = projectGuideFileSchema.parse(JSON.parse(await readFile(projectGuideFile(id), 'utf8')));
    const createdAt = await readCreatedAt(id);
    return { id, ...guide, createdAt };
  } catch {
    return undefined;
  }
}

async function readCreatedAt(id: string): Promise<string> {
  try {
    return (JSON.parse(await readFile(projectMetaFile(id), 'utf8')) as { createdAt: string }).createdAt;
  } catch {
    return (await stat(projectGuideFile(id))).birthtime.toISOString();
  }
}

/** 오래된 순이 아니라 만든 순서(최신 먼저)로 돌려준다. */
export async function listProjects(): Promise<Project[]> {
  let ids: string[];
  try {
    ids = await readdir(projectsRoot());
  } catch {
    return [];
  }
  const projects = await Promise.all(ids.map((id) => readProject(id)));
  return projects
    .filter((p): p is Project => Boolean(p))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
