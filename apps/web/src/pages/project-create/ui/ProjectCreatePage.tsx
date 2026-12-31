import { CreateProjectForm } from '@/features/create-project';

export function ProjectCreatePage() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-extrabold tracking-tight">새 프로젝트</h1>
        <p className="text-sm text-ink/70">
          프로젝트는 편집 방식이 같은 일감 한 묶음이에요. 유형과 편집 가이드를 한 번 정해 두면 영상을 만들 때마다 자동으로 따라요.
        </p>
      </section>
      <CreateProjectForm />
    </div>
  );
}
