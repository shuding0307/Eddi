import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 저장소 루트. `apps/web/src/shared/server` 에서 다섯 단계 위. */
export function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
}

/** 업로드·산출물 위치. Supabase Storage 를 붙이기 전까지는 로컬 디스크. */
/** 프로젝트 폴더. 편집 가이드(`project.json`)와 레퍼런스 프레임이 들어 있다. */
export const projectDir = (id: string) => join(dataDir(), 'projects', id);

export function dataDir(): string {
  return process.env.EDDI_DATA_DIR ?? join(repoRoot(), '.work', 'web');
}
