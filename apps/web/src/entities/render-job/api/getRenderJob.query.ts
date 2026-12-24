import { listJobs, readJob } from './jobStore.service';

export const getRenderJob = readJob;
export const getRecentRenderJobs = listJobs;
