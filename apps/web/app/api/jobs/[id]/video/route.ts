import {
  baseFile,
  getRenderJob,
  outputFile,
  serveFile,
  versionVideo,
} from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

/**
 * 영상 mp4 를 보낸다. 기본은 자막까지 입힌 영상(자막 확인 중이거나 완료),
 * `?stage=cuts` 는 컷 확인용 자막 없는 컷 편집본, `?version=N` 은 쌓아 둔 이전 버전이다.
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
  const version = Number(url.searchParams.get('version'));
  // 목록에 있는 번호만 파일 경로로 쓴다.
  const file = job.versions?.some((v) => v.n === version) ? versionVideo(id, version) : outputFile(id);
  return serveFile(req, file, 'video/mp4', {
    ...(download ? { 'Content-Disposition': `attachment; filename="eddi-${id.slice(0, 8)}.mp4"` } : {}),
  });
}
