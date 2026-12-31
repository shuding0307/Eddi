import Link from 'next/link';
import { notFound } from 'next/navigation';

import { getProject } from '@/entities/project/server';
import { CreateRenderJobForm } from '@/features/create-render-job';

interface Props {
  projectId: string;
}

export async function ProjectNewJobPage({ projectId }: Props) {
  const project = await getProject(projectId);
  if (!project) notFound();

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <Link href={`/projects/${project.id}`} className="text-xs text-ink/60 hover:text-ink">
          ← {project.name}
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight">새 영상 만들기</h1>
        <p className="text-sm text-ink/70">
          클립과 설명을 올리면 이 프로젝트의 편집 가이드와 레퍼런스에 맞춰 편집해요.
        </p>
      </section>
      <CreateRenderJobForm
        project={{ id: project.id, type: project.type, maxDuration: project.maxDuration }}
      />
    </div>
  );
}
