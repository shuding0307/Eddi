import { notFound } from 'next/navigation';

import { getRenderJob } from '@/entities/render-job/server';
import { RenderJobPanel } from '@/widgets/render-job-panel';

interface Props {
  jobId: string;
}

export async function RenderJobPage({ jobId }: Props) {
  const job = await getRenderJob(jobId);
  if (!job) notFound();
  return <RenderJobPanel initialJob={job} />;
}
