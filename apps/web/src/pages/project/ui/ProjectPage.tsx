import Link from 'next/link';
import { notFound } from 'next/navigation';

import { getProject } from '@/entities/project/server';
import { JobStatusBadge } from '@/entities/render-job';
import { getProjectRenderJobs } from '@/entities/render-job/server';
import { VIDEO_TYPE_INFO } from '@/entities/video-type';
import { Card } from '@/shared/ui';

interface Props {
  projectId: string;
}

export async function ProjectPage({ projectId }: Props) {
  const project = await getProject(projectId);
  if (!project) notFound();
  const jobs = await getProjectRenderJobs(project.id);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="truncate text-2xl font-extrabold tracking-tight">{project.name}</h1>
          <p className="text-sm text-ink/60">
            {VIDEO_TYPE_INFO[project.type].label}
            {project.maxDuration ? ` · 최대 ${project.maxDuration}초` : ''}
          </p>
        </div>
        <Link
          href={`/projects/${project.id}/new`}
          className="inline-flex h-11 items-center rounded-lg bg-ink px-5 text-sm font-semibold text-paper hover:bg-ink/85"
        >
          + 새 영상 만들기
        </Link>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-ink/60">편집 가이드</h2>
        <Card className="whitespace-pre-wrap text-sm">
          {project.guidelines || <span className="text-ink/50">아직 적은 가이드가 없어요.</span>}
        </Card>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-ink/60">레퍼런스 ({project.references.length})</h2>
        {project.references.length === 0 ? (
          <Card className="text-sm text-ink/50">아직 레퍼런스 영상이 없어요.</Card>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {project.references.map((ref) => (
              <li key={ref.id}>
                <Card className="flex h-full flex-col gap-1 text-sm">
                  <b className="truncate">{ref.name}</b>
                  <span className="text-xs text-ink/60">
                    {ref.duration}초 · 컷 {ref.cuts}번 · 평균 {ref.avgCutSec}초
                  </span>
                  {ref.structure && <span className="text-xs text-ink/70">{ref.structure}</span>}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-ink/60">영상</h2>
        {jobs.length === 0 ? (
          <Card className="text-sm text-ink/50">
            아직 만든 영상이 없어요. 오른쪽 위 <b>새 영상 만들기</b>로 시작해 보세요.
          </Card>
        ) : (
          <ul className="flex flex-col gap-2">
            {jobs.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/jobs/${job.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-ink/10 bg-white px-4 py-3 text-sm hover:border-ink/30"
                >
                  <span className="min-w-0 truncate">{job.description}</span>
                  <JobStatusBadge status={job.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
