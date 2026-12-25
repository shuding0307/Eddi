import { clipFile, clipNameAt, getRenderJob, serveFile } from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};

/** 검토 화면에서 반복 테이크를 미리 들어 볼 수 있게 원본 클립 n번(1부터)을 보낸다. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params;
  const job = await getRenderJob(id);
  const index = Number(n);
  if (!job || !Number.isInteger(index) || index < 1) return new Response('not found', { status: 404 });

  const name = await clipNameAt(id, index);
  if (!name) return new Response('not found', { status: 404 });
  const ext = /\.[^.]+$/.exec(name)?.[0] ?? '';
  return serveFile(req, clipFile(id, name), TYPES[ext] ?? 'video/mp4');
}
