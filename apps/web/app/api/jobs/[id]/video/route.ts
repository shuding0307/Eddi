import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

import { getRenderJob, outputFile } from '@/entities/render-job/server';

export const dynamic = 'force-dynamic';

/** 완성 mp4 를 보낸다. 브라우저 재생·탐색을 위해 Range 요청을 지원한다. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await getRenderJob(id);
  if (!job || job.status !== 'done') return new Response('not found', { status: 404 });

  const file = outputFile(id);
  const { size } = await stat(file);
  const headers = new Headers({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
  if (new URL(req.url).searchParams.get('download')) {
    headers.set('Content-Disposition', `attachment; filename="eddi-${id.slice(0, 8)}.mp4"`);
  }

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  headers.set('Content-Length', String(end - start + 1));

  const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
  return new Response(stream, { status, headers });
}
