import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

/** 파일을 보낸다. 브라우저 재생·탐색을 위해 Range 요청을 지원한다. */
export async function serveFile(
  req: Request,
  file: string,
  contentType: string,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  let size: number;
  try {
    ({ size } = await stat(file));
  } catch {
    return new Response('not found', { status: 404 });
  }
  const headers = new Headers({ 'Content-Type': contentType, 'Accept-Ranges': 'bytes', ...extraHeaders });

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
