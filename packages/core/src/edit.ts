import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { EditPlan } from "./schema.js";

const run = promisify(execFile);

export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1920;
export const OUTPUT_FPS = 30;
export const TARGET_LUFS = -14;

const t = (n: number) => n.toFixed(3);

/**
 * 타임라인 구간을 잘라 이어 붙이고 9:16 으로 크롭한 뒤 음량을 맞추는 FFmpeg 인자를 만든다.
 * 구간마다 입력을 따로 열어 필터 그래프를 단순하게 유지한다. 세로 영상의 회전
 * 메타데이터는 FFmpeg 의 자동 회전이 처리한다.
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

    filters.push(
      `[${i}:v]trim=start=${t(seg.start)}:end=${t(seg.end)},setpts=PTS-STARTPTS,` +
        `scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:force_original_aspect_ratio=increase,` +
        `crop=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT},setsar=1,fps=${OUTPUT_FPS}[v${i}]`,
    );
    if (clip.hasAudio) {
      filters.push(
        `[${i}:a]atrim=start=${t(seg.start)}:end=${t(seg.end)},asetpts=PTS-STARTPTS,` +
          `aresample=44100,aformat=channel_layouts=stereo[a${i}]`,
      );
    } else {
      filters.push(
        `anullsrc=r=44100:cl=stereo,atrim=duration=${t(seg.end - seg.start)},asetpts=PTS-STARTPTS[a${i}]`,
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
