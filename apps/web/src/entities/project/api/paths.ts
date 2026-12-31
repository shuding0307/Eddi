import { join } from 'node:path';

import { dataDir, projectDir } from '@/shared/server';

export { projectDir };
export const projectsRoot = () => join(dataDir(), 'projects');
/** `packages/core` 의 `project init` 이 만드는 편집 가이드 파일 */
export const projectGuideFile = (id: string) => join(projectDir(id), 'project.json');
/** 화면용 메타(만든 시각). 편집 가이드 스키마를 건드리지 않으려고 따로 둔다. */
export const projectMetaFile = (id: string) => join(projectDir(id), 'meta.json');
