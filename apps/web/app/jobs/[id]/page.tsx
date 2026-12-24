import { RenderJobPage } from '@/pages/render-job';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RenderJobPage jobId={id} />;
}
