import { getRenderJob, readPlanView } from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

/** 단계별 확인 화면에 보여 줄 편집 계획(컷 구간과 자막). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getRenderJob(id);
  const plan = job && (await readPlanView(id));
  if (!job || !plan) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json(plan, { headers: { 'Cache-Control': 'no-store' } });
}
