import Link from 'next/link';

import { getProjects } from '@/entities/project/server';
import { VIDEO_TYPE_INFO } from '@/entities/video-type';

export async function HomePage() {
  const projects = await getProjects();

  if (projects.length === 0) {
    return (
      <section className="flex flex-col items-start gap-4 pt-8">
        <h1 className="text-2xl font-extrabold tracking-tight">클립만 올리면 숏폼이 나와요</h1>
        <p className="text-sm text-ink/70">
          먼저 프로젝트를 만들어 주세요. 영상 유형과 편집 가이드를 정해 두면, 클립과 설명만 올려도 같은 스타일로 편집해 드려요.
        </p>
        <Link
          href="/projects/new"
          className="inline-flex h-11 items-center rounded-lg bg-ink px-5 text-sm font-semibold text-paper hover:bg-ink/85"
        >
          첫 프로젝트 만들기
        </Link>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-extrabold tracking-tight">프로젝트</h1>
      <ul className="grid gap-3 sm:grid-cols-2">
        {projects.map((p) => (
          <li key={p.id}>
            <Link
              href={`/projects/${p.id}`}
              className="flex h-full flex-col gap-1 rounded-xl border border-ink/10 bg-white p-5 hover:border-ink/30"
            >
              <b className="truncate">{p.name}</b>
              <span className="text-xs text-ink/60">
                {VIDEO_TYPE_INFO[p.type].label} · 레퍼런스 {p.references.length}개
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
