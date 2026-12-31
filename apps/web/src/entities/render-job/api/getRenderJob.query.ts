import { listJobs, readJob } from './jobStore.service';

export const getRenderJob = readJob;
export const getRecentRenderJobs = listJobs;
export const getProjectRenderJobs = (projectId: string, limit = 50) => listJobs(limit, projectId);
