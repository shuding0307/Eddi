import { execFile } from "node:child_process";
import { basename, extname, resolve } from "node:path";
import { promisify } from "node:util";
import type { Clip } from "./schema.js";

const run = promisify(execFile);

export type SilenceRange = { start: number; end: number };

type ProbeStream = {
  codec_type?: string;
  width?: number;
  height?: number;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
};

type ProbeResult = {
  streams?: ProbeStream[];
  format?: { duration?: string };
};

export function normalizeRotation(deg: number): number {
  return ((Math.round(deg) % 360) + 360) % 360;
}

/** 폰 세로 영상은 회전 메타데이터로 저장되므로 표시 기준 크기와 회전을 함께 돌려준다. */
export async function probeClip(path: string, id?: string): Promise<Clip> {
  const abs = resolve(path);
  const { stdout } = await run("ffprobe", [
    "-v", "error",
    "-print_format", "json",
    "-show_streams",
    "-show_format",
    abs,
  ]);
  const info = JSON.parse(stdout) as ProbeResult;
  const video = info.streams?.find((s) => s.codec_type === "video");
  if (!video?.width || !video.height) {
    throw new Error(`no video stream: ${path}`);
  }
  const duration = Number(info.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`cannot read duration: ${path}`);
  }

  const sideRotation = video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation;
  // displaymatrix 는 반시계 방향 음수 값, 구형 `rotate` 태그는 시계 방향 양수 값이다.
  const rotation = normalizeRotation(
    sideRotation !== undefined ? -sideRotation : Number(video.tags?.rotate ?? 0),
  );
  const swapped = rotation === 90 || rotation === 270;

  return {
    id: id ?? basename(abs, extname(abs)),
    path: abs,
    duration,
    width: swapped ? video.height : video.width,
    height: swapped ? video.width : video.height,
    rotation,
    hasAudio: info.streams?.some((s) => s.codec_type === "audio") ?? false,
  };
}

/** 이보다 짧은 쉼은 무음으로 보지 않는다. 숨 고르는 틈까지 잘라 템포를 빠르게 하려고 0.25초로 둔다. */
export const MIN_SILENCE_SEC = 0.25;

export function parseSilence(stderr: string, duration: number): SilenceRange[] {
  const ranges: SilenceRange[] = [];
  let start: number | undefined;
  for (const line of stderr.split("\n")) {
    const s = line.match(/silence_start: (-?[\d.]+)/);
    if (s) {
      start = Math.max(0, Number(s[1]));
      continue;
    }
    const e = line.match(/silence_end: (-?[\d.]+)/);
    if (e && start !== undefined) {
      ranges.push({ start, end: Number(e[1]) });
      start = undefined;
    }
  }
  // 파일 끝까지 이어지는 무음은 silence_end 가 출력되지 않는다.
  if (start !== undefined && duration > start) {
    ranges.push({ start, end: duration });
  }
  return ranges;
}

export async function detectSilence(
  clip: Clip,
  opts: { noiseDb?: number; minDuration?: number } = {},
): Promise<SilenceRange[]> {
  if (!clip.hasAudio) return [{ start: 0, end: clip.duration }];
  const { noiseDb = -35, minDuration = MIN_SILENCE_SEC } = opts;
  const { stderr } = await run(
    "ffmpeg",
    [
      "-hide_banner", "-nostats",
      "-i", clip.path,
      "-vn",
      "-af", `silencedetect=noise=${noiseDb}dB:d=${minDuration}`,
      "-f", "null", "-",
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return parseSilence(stderr, clip.duration);
}

/** 무음 구간의 보수 구간(말하는 구간)을 돌려준다. */
export function invertRanges(silence: SilenceRange[], duration: number): SilenceRange[] {
  const out: SilenceRange[] = [];
  let cursor = 0;
  for (const r of [...silence].sort((a, b) => a.start - b.start)) {
    if (r.start > cursor) out.push({ start: cursor, end: r.start });
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < duration) out.push({ start: cursor, end: duration });
  return out;
}
