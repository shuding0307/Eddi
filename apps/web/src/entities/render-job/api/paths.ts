import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 저장소 루트. `apps/web/src/entities/render-job/api` 에서 다섯 단계 위. */
export function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../..');
}

/** 업로드·산출물 위치. Supabase Storage 를 붙이기 전까지는 로컬 디스크. */
export function dataDir(): string {
  return process.env.EDDI_DATA_DIR ?? join(repoRoot(), '.work', 'web');
}

export const jobDir = (id: string) => join(dataDir(), 'jobs', id);
export const jobFile = (id: string) => join(jobDir(id), 'job.json');
export const outputFile = (id: string) => join(jobDir(id), 'out.mp4');
export const reviewFile = (id: string) => join(jobDir(id), 'out.review.json');
export const clipFile = (id: string, name: string) => join(jobDir(id), 'clips', name);
export const referencesDir = (id: string) => join(jobDir(id), 'references');
export const scriptFile = (id: string) => join(jobDir(id), 'script.txt');
