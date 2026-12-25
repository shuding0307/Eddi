import { getRenderJob, readReview } from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

/** 검토 대기 중인 작업의 반복 테이크 묶음. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getRenderJob(id);
  const review = job && (await readReview(id));
  if (!job || !review) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json(review, { headers: { 'Cache-Control': 'no-store' } });
}
