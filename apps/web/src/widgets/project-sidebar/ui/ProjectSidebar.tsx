import Link from 'next/link';

import { getProjects } from '@/entities/project/server';

import { SidebarLink } from './SidebarLink';

/** 프로젝트 목록과 새 프로젝트 진입점. 모든 화면 왼쪽(좁은 화면에서는 위)에 붙는다. */
export async function ProjectSidebar() {
  const projects = await getProjects();

  return (
    <aside className="flex shrink-0 flex-col gap-4 border-b border-ink/10 px-4 py-4 md:sticky md:top-0 md:h-screen md:w-60 md:border-b-0 md:border-r md:py-6">
      <Link href="/" className="px-3 text-lg font-extrabold tracking-tight">
        Eddi
      </Link>

      <Link
        href="/projects/new"
        className="inline-flex h-10 items-center justify-center rounded-lg border border-ink/20 bg-white text-sm font-semibold hover:border-ink/50"
      >
        + 새 프로젝트
      </Link>

      <nav aria-label="프로젝트" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        <span className="px-3 pb-1 text-xs font-semibold text-ink/50">프로젝트</span>
        {projects.length === 0 && <p className="px-3 text-xs text-ink/50">아직 프로젝트가 없어요.</p>}
        {projects.map((p) => (
          <SidebarLink key={p.id} href={`/projects/${p.id}`}>
            {p.name}
          </SidebarLink>
        ))}
      </nav>
    </aside>
  );
}
