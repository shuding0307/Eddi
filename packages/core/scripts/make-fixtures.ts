import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

type Part = { say: string } | { silence: number };
type Spec = { name: string; width: number; height: number; parts: Part[] };

const SPECS: Spec[] = [
  {
    name: "talk-landscape",
    width: 1920,
    height: 1080,
    parts: [
      { silence: 1.5 },
      { say: "안녕하세요 오늘은 새로 나온 보조배터리를 소개합니다" },
      { silence: 2 },
      { say: "크기가 작고 충전 속도가 빠릅니다" },
      { silence: 1.5 },
    ],
  },
  {
    name: "demo-portrait",
    width: 1080,
    height: 1920,
    parts: [
      { say: "케이블을 연결하면 바로 충전이 시작됩니다" },
      { silence: 2.5 },
      { say: "구매 링크는 프로필에 있습니다" },
    ],
  },
  {
    name: "silent-broll",
    width: 1920,
    height: 1080,
    parts: [{ silence: 6 }],
  },
];

function probeDuration(file: string): number {
  const out = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file,
  ]);
  return Number(out.toString().trim());
}

export function makeFixtures(outDir: string): string[] {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const outputs: string[] = [];

  for (const spec of SPECS) {
    const inputs: string[] = [];
    const filters: string[] = [];
    let total = 0;
    spec.parts.forEach((part, i) => {
      if ("say" in part) {
        const file = join(outDir, `${spec.name}-${i}.aiff`);
        execFileSync("say", ["-v", "Yuna", "-o", file, part.say]);
        total += probeDuration(file);
        inputs.push("-i", file);
      } else {
        total += part.silence;
        inputs.push("-f", "lavfi", "-t", String(part.silence), "-i", "anullsrc=r=44100:cl=mono");
      }
      filters.push(`[${i}:a]aresample=44100,aformat=channel_layouts=mono[a${i}]`);
    });
    const n = spec.parts.length;
    const concat = `${filters.join(";")};${spec.parts.map((_, i) => `[a${i}]`).join("")}concat=n=${n}:v=0:a=1[aout]`;
    const out = join(outDir, `${spec.name}.mp4`);
    execFileSync("ffmpeg", [
      "-y", "-v", "error",
      ...inputs,
      "-f", "lavfi", "-t", total.toFixed(3), "-i", `testsrc2=size=${spec.width}x${spec.height}:rate=30`,
      "-filter_complex", concat,
      "-map", `${n}:v`, "-map", "[aout]",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
      "-t", total.toFixed(3), out,
    ]);
    outputs.push(out);
  }
  return outputs;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? ".work/fixtures";
  for (const f of makeFixtures(dir)) console.log(f);
}
