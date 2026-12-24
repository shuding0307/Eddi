import Link from 'next/link';

import { JobStatusBadge } from '@/entities/render-job';
import { getRecentRenderJobs } from '@/entities/render-job/server';
import { VIDEO_TYPE_INFO } from '@/entities/video-type';
import { CreateRenderJobForm } from '@/features/create-render-job';

export async function HomePage() {
  const recent = await getRecentRenderJobs(5);

  return (
    <div className="flex flex-col gap-12">
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-extrabold tracking-tight">클립만 올리면 숏폼이 나와요</h1>
        <p className="text-sm text-ink/70">
          영상 유형을 고르고 클립과 설명을 올리면, 무음을 자르고 자막을 입힌 9:16 영상을 만들어 드려요.
        </p>
      </section>

      <CreateRenderJobForm />

      {recent.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-ink/60">최근 작업</h2>
          <ul className="flex flex-col gap-2">
            {recent.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/jobs/${job.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-ink/10 bg-white px-4 py-3 text-sm hover:border-ink/30"
                >
                  <span className="min-w-0 truncate">
                    <b>{VIDEO_TYPE_INFO[job.type].label}</b> · {job.description}
                  </span>
                  <JobStatusBadge status={job.status} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
