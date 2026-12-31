import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProject, isProjectId, listProjects, readProject } from './projectStore.service';

describe('projectStore', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'eddi-projects-'));
    process.env.EDDI_DATA_DIR = dir;
  });

  afterEach(async () => {
    delete process.env.EDDI_DATA_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('core CLI 로 프로젝트를 만들고 읽는다', async () => {
    const created = await createProject({ name: '회사 릴스', type: 'talking-head', guidelines: '50초 안, 반말' });
    expect(isProjectId(created.id)).toBe(true);

    const read = await readProject(created.id);
    expect(read).toMatchObject({ name: '회사 릴스', type: 'talking-head', guidelines: '50초 안, 반말', references: [] });
  });

  it('목록은 최근에 만든 프로젝트가 앞에 온다', async () => {
    const first = await createProject({ name: '첫째', type: 'reaction', guidelines: '' });
    const second = await createProject({ name: '둘째', type: 'product-demo', guidelines: '' });
    expect((await listProjects()).map((p) => p.id)).toEqual([second.id, first.id]);
  });

  it('없는 프로젝트나 잘못된 id 는 undefined', async () => {
    expect(await readProject('nope')).toBeUndefined();
    expect(await readProject('00000000-0000-4000-8000-000000000000')).toBeUndefined();
  });
});
