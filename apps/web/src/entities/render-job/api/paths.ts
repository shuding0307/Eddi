import { join } from 'node:path';

import { dataDir, projectDir, repoRoot } from '@/shared/server';

export { dataDir, projectDir, repoRoot };

export const jobDir = (id: string) => join(dataDir(), 'jobs', id);
export const jobFile = (id: string) => join(jobDir(id), 'job.json');
export const outputFile = (id: string) => join(jobDir(id), 'out.mp4');
export const planFile = (id: string) => join(jobDir(id), 'out.plan.json');
export const transcriptsFile = (id: string) => join(jobDir(id), 'out.transcripts.json');
export const baseFile = (id: string) => join(jobDir(id), 'out.base.mp4');
export const reviewFile = (id: string) => join(jobDir(id), 'out.review.json');
export const clipFile = (id: string, name: string) => join(jobDir(id), 'clips', name);
export const referencesDir = (id: string) => join(jobDir(id), 'references');
export const scriptFile = (id: string) => join(jobDir(id), 'script.txt');
