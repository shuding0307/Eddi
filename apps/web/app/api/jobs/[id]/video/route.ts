import { getRenderJob, outputFile, serveFile } from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

/** 완성 mp4 를 보낸다. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getRenderJob(id);
  if (!job || job.status !== 'done') return new Response('not found', { status: 404 });

  const download = new URL(req.url).searchParams.get('download');
  return serveFile(req, outputFile(id), 'video/mp4', {
    ...(download ? { 'Content-Disposition': `attachment; filename="eddi-${id.slice(0, 8)}.mp4"` } : {}),
  });
}
