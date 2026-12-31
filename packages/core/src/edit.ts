import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { turnFilter } from "./orient.js";
import { type EditPlan, segmentDuration } from "./schema.js";

const run = promisify(execFile);

export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1920;
export const OUTPUT_FPS = 30;
export const TARGET_LUFS = -14;

const t = (n: number) => n.toFixed(3);

/** 구간 이음새의 딱 소리를 막으려고 오디오 양끝을 0.01초씩 줄였다 키운다. */
const EDGE_FADE_SEC = 0.01;
function edgeFades(duration: number): string {
  const d = Math.min(EDGE_FADE_SEC, duration / 2);
  return `afade=t=in:d=${t(d)},afade=t=out:st=${t(Math.max(0, duration - d))}:d=${t(d)}`;
}

/** atempo 한 번은 0.5~2배만 받아서, 그 이상은 여러 번 이어 붙인다. */
export function atempoChain(speed: number): string {
  const parts: string[] = [];
  let rest = speed;
  while (rest > 2 + 1e-9) {
    parts.push("atempo=2");
    rest /= 2;
  }
  parts.push(`atempo=${rest.toFixed(4)}`);
  return parts.join(",");
}

/**
 * 타임라인 구간을 잘라 이어 붙이고 9:16 으로 크롭한 뒤 음량을 맞추는 FFmpeg 인자를 만든다.
 * 구간마다 입력을 따로 열어 필터 그래프를 단순하게 유지한다. 메타데이터 회전은 FFmpeg 의
 * 자동 회전이, 옆으로 누운 화면의 보정 회전(`clip.turn`)과 배속(`seg.speed`)은 여기서 처리한다.
 */
export function buildEditArgs(plan: EditPlan, outPath: string): string[] {
  const clips = new Map(plan.clips.map((c) => [c.id, c]));
  const inputs: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];

  plan.timeline.forEach((seg, i) => {
    const clip = clips.get(seg.clipId);
    if (!clip) throw new Error(`unknown clipId: ${seg.clipId}`);
    inputs.push("-i", clip.path);

    const speed = seg.speed ?? 1;
    const turn = turnFilter(clip.turn);
    filters.push(
      `[${i}:v]trim=start=${t(seg.start)}:end=${t(seg.end)},setpts=PTS-STARTPTS,` +
        (speed === 1 ? "" : `setpts=PTS/${speed},`) +
        (turn ? `${turn},` : "") +
        `scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:force_original_aspect_ratio=increase,` +
        `crop=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT},setsar=1,fps=${OUTPUT_FPS}[v${i}]`,
    );
    if (clip.hasAudio) {
      filters.push(
        `[${i}:a]atrim=start=${t(seg.start)}:end=${t(seg.end)},asetpts=PTS-STARTPTS,` +
          (speed === 1 ? "" : `${atempoChain(speed)},`) +
          `aresample=44100,aformat=channel_layouts=stereo,${edgeFades(segmentDuration(seg))}[a${i}]`,
      );
    } else {
      filters.push(
        `anullsrc=r=44100:cl=stereo,atrim=duration=${t(segmentDuration(seg))},asetpts=PTS-STARTPTS[a${i}]`,
      );
    }
    labels.push(`[v${i}][a${i}]`);
  });

  const n = plan.timeline.length;
  filters.push(`${labels.join("")}concat=n=${n}:v=1:a=1[vcat][acat]`);
  filters.push(`[acat]loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11[aout]`);

  return [
    "-y", "-hide_banner", "-v", "error",
    ...inputs,
    "-filter_complex", filters.join(";"),
    "-map", "[vcat]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
    "-movflags", "+faststart",
    outPath,
  ];
}

export async function runEdit(plan: EditPlan, outPath: string): Promise<void> {
  await run("ffmpeg", buildEditArgs(plan, outPath), { maxBuffer: 16 * 1024 * 1024 });
}
