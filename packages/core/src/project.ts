import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { probeClip } from "./analyze.js";
import { extractFrames } from "./claude/frames.js";
import type { PlannerGuide, ReferenceAnalysis, ReferenceAnalyzer, ReferenceImage } from "./providers.js";
import { MAX_DURATION_SEC, Template, VideoType } from "./schema.js";

const run = promisify(execFile);

export const MAX_GUIDELINE_CHARS = 4000;
export const MAX_PROJECT_REFERENCES = 5;
/** 레퍼런스 한 개당 AI 에 보여 주는 대표 프레임 수 */
export const REFERENCE_FRAMES = 4;
/** 컷 전환으로 보는 장면 변화 정도(ffmpeg scene score). 낮을수록 민감하다. */
const SCENE_THRESHOLD = 0.3;

const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

/** 레퍼런스 영상 하나를 올릴 때 한 번 분석해 저장하는 요약. 작업마다 영상을 다시 분석하지 않는다. */
export const ReferenceSummary = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  duration: z.number().positive(),
  /** 컷 전환 횟수(측정값) */
  cuts: z.number().int().nonnegative(),
  /** 컷 하나의 평균 길이(초, 측정값) */
  avgCutSec: z.number().positive(),
  /** 아래 네 항목은 AI 가 영상을 보고 쓴다. AI 가 없으면 빈 문자열. */
  structure: z.string(),
  pacing: z.string(),
  captions: z.string(),
  tone: z.string(),
  /** 프로젝트 폴더 기준 대표 프레임 파일 */
  frames: z.array(z.string()),
});
export type ReferenceSummary = z.infer<typeof ReferenceSummary>;

export const ProjectGuide = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  type: VideoType,
  /** 크리에이터가 적은 편집 가이드라인(길이, 말투, 훅, 자막 톤, 금지 표현, 필수 CTA 등) */
  guidelines: z.string().max(MAX_GUIDELINE_CHARS),
  /** 이 프로젝트의 영상 길이 상한(초). 생략하면 작업 입력을 따른다. */
  maxDuration: z.number().min(5).max(MAX_DURATION_SEC).optional(),
  /** 작업마다 같이 쓰는 템플릿 기본값(자막 스타일·위치·서체, 제품명, CTA). 작업 입력이 우선한다. */
  template: Template.omit({ id: true, hookText: true }).partial().default({}),
  references: z.array(ReferenceSummary).max(MAX_PROJECT_REFERENCES),
});
export type ProjectGuide = z.infer<typeof ProjectGuide>;

export type LoadedProject = {
  dir: string;
  guide: ProjectGuide;
  /** 레퍼런스 대표 프레임을 레퍼런스 순서대로 읽은 것 */
  frames: ReferenceImage[];
};

const projectFile = (dir: string) => join(dir, "project.json");

export type CreateProjectInput = Pick<ProjectGuide, "name" | "type"> &
  Partial<Pick<ProjectGuide, "guidelines" | "maxDuration" | "template">>;

export async function createProject(dir: string, input: CreateProjectInput): Promise<ProjectGuide> {
  const guide = ProjectGuide.parse({ version: 1, guidelines: "", references: [], ...input });
  await mkdir(join(dir, "references"), { recursive: true });
  await writeFile(projectFile(dir), JSON.stringify(guide, null, 2));
  return guide;
}

export async function readProject(dir: string): Promise<ProjectGuide> {
  let raw: string;
  try {
    raw = await readFile(projectFile(dir), "utf8");
  } catch {
    throw new Error(`프로젝트를 찾을 수 없어요: ${dir}`);
  }
  return ProjectGuide.parse(JSON.parse(raw));
}

export async function writeProject(dir: string, guide: ProjectGuide): Promise<void> {
  await writeFile(projectFile(dir), JSON.stringify(ProjectGuide.parse(guide), null, 2));
}

export async function loadProject(dir: string): Promise<LoadedProject> {
  const guide = await readProject(dir);
  const frames: ReferenceImage[] = [];
  for (const ref of guide.references) {
    for (const file of ref.frames) {
      const data = await readFile(join(dir, file));
      frames.push({ mimeType: "image/jpeg", data: data.toString("base64") });
    }
  }
  return { dir, guide, frames };
}

/** 컷 전환 횟수. ffmpeg 의 scene 점수로 센다. */
export async function countCuts(path: string): Promise<number> {
  const { stderr } = await run(
    "ffmpeg",
    ["-v", "info", "-i", resolve(path), "-an", "-vf", `select='gt(scene,${SCENE_THRESHOLD})',showinfo`, "-f", "null", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return (stderr.match(/pts_time:/g) ?? []).length;
}

/** 레퍼런스 영상을 분석해 프로젝트에 더한다. 영상 파일은 복사하지 않고 요약과 대표 프레임만 저장한다. */
export async function addReference(
  dir: string,
  videoPath: string,
  analyzer: ReferenceAnalyzer,
  name?: string,
): Promise<ReferenceSummary> {
  const guide = await readProject(dir);
  if (guide.references.length >= MAX_PROJECT_REFERENCES) {
    throw new Error(`레퍼런스 영상은 프로젝트당 ${MAX_PROJECT_REFERENCES}개까지 둘 수 있어요`);
  }
  const clip = await probeClip(videoPath, "reference");
  const cuts = await countCuts(videoPath);
  const frames = await extractFrames(clip, REFERENCE_FRAMES);
  if (frames.length === 0) throw new Error(`레퍼런스 영상에서 프레임을 뽑지 못했어요: ${videoPath}`);

  const taken = new Set(guide.references.map((r) => r.id));
  let n = 1;
  while (taken.has(`ref${n}`)) n++;
  const id = `ref${n}`;

  const avgCutSec = round(clip.duration / (cuts + 1));
  const analysis: ReferenceAnalysis = await analyzer.analyze({ clip, frames, cuts, avgCutSec });

  await mkdir(join(dir, "references"), { recursive: true });
  const files: string[] = [];
  for (const [i, buf] of frames.entries()) {
    const file = join("references", `${id}-${i + 1}.jpg`);
    await writeFile(join(dir, file), buf);
    files.push(file);
  }
  const summary = ReferenceSummary.parse({
    id,
    name: name ?? basename(videoPath),
    duration: round(clip.duration),
    cuts,
    avgCutSec: Math.max(avgCutSec, 0.1),
    ...analysis,
    frames: files,
  });
  await writeProject(dir, { ...guide, references: [...guide.references, summary] });
  return summary;
}

/** 레퍼런스를 프로젝트에서 빼고 대표 프레임 파일도 지운다. */
export async function removeReference(dir: string, id: string): Promise<void> {
  const guide = await readProject(dir);
  const target = guide.references.find((r) => r.id === id);
  if (!target) throw new Error(`레퍼런스 ${id} 가 없어요`);
  await Promise.all(target.frames.map((f) => rm(join(dir, f), { force: true })));
  await writeProject(dir, { ...guide, references: guide.references.filter((r) => r.id !== id) });
}

/** 편집 계획 AI 에 넘길 형태. 레퍼런스 요약에서 파일 경로는 빼고 프레임은 따로 붙인다. */
export function toPlannerGuide(project: LoadedProject): PlannerGuide {
  const { guide } = project;
  return {
    name: guide.name,
    guidelines: guide.guidelines,
    references: guide.references.map(({ id: _id, frames: _frames, ...rest }) => rest),
    frames: project.frames,
  };
}

/** 작업을 만들 때 프로젝트에서 채우는 기본값. 작업에서 직접 넣은 값이 항상 우선한다. */
export function projectDefaults(guide: ProjectGuide) {
  return { type: guide.type, maxDuration: guide.maxDuration, template: guide.template };
}
