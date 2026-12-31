import { ProjectPage } from '@/pages/project';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProjectPage projectId={id} />;
}
