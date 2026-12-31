import { baseFile, getRenderJob, outputFile, serveFile } from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

/**
 * 영상 mp4 를 보낸다. 기본은 자막까지 입힌 영상(자막 확인 중이거나 완료),
 * `?stage=cuts` 는 컷 확인용 자막 없는 컷 편집본이다.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getRenderJob(id);
  const url = new URL(req.url);

  if (url.searchParams.get('stage') === 'cuts') {
    if (!job || job.status !== 'review-cuts') return new Response('not found', { status: 404 });
    return serveFile(req, baseFile(id), 'video/mp4');
  }

  if (!job || (job.status !== 'done' && job.status !== 'review-captions')) {
    return new Response('not found', { status: 404 });
  }
  const download = url.searchParams.get('download');
  return serveFile(req, outputFile(id), 'video/mp4', {
    ...(download ? { 'Content-Disposition': `attachment; filename="eddi-${id.slice(0, 8)}.mp4"` } : {}),
  });
}
