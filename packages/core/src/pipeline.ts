import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { detectSilence, probeClip } from "./analyze.js";
import { tightenPlan } from "./tighten.js";
import { runEdit } from "./edit.js";
import { MockFrameDescriber, MockOrientationDetector, MockPlanner, MockStt } from "./mocks.js";
import { applyTurn } from "./orient.js";
import { type PlanResult, planWithFallback } from "./plan.js";
import type {
  ClipAnalysis,
  FrameDescriber,
  OrientationDetector,
  PlannerGuide,
  PlannerProvider,
  SttProvider,
  Transcript,
} from "./providers.js";
import { type ScriptMatch, alignScript, captionsForTimeline, splitScript } from "./script.js";
import { prepareReferences } from "./references.js";
import { type ReviseNote, type ReviserProvider, type Revision, annotatedFrame, revisePlan } from "./revise.js";
import { type RetakeGroup, applyRetakeChoices, detectRetakes } from "./retakes.js";
import { EditPlan, MAX_DURATION_SEC, type Template, type VideoType } from "./schema.js";
import { dropSilentWords } from "./transcript.js";

/** 대본이 이 단어 수보다 짧으면 사실상 말이 없는 클립이다. whisper 는 소리 없는 구간에서도 한두 마디를 지어낸다. */
const MIN_WORDS_FOR_SPEECH = 5;

/**
 * 화면 설명(프레임 이해)이 필요한 클립인지. 말이 없거나 거의 없는 클립은 화면을 봐야 무엇인지 알 수 있다.
 * 반응형은 얼굴 클립과 사용 클립을 구분해야 하므로 말이 있어도 항상 설명을 받는다. 그 밖에는 비용을 아끼려고 생략한다.
 */
export function needsFrames(type: VideoType, transcript: Transcript | undefined): boolean {
  if (type === "reaction") return true;
  return (transcript?.words.length ?? 0) < MIN_WORDS_FOR_SPEECH;
}

export type PlanStageOptions = {
  type: VideoType;
  description: string;
  clipPaths: string[];
  outPath: string;
  stt?: SttProvider;
  planner?: PlannerProvider;
  describer?: FrameDescriber;
  orientation?: OrientationDetector;
  /** 영상 길이 상한(초). 기본은 60. */
  maxDuration?: number;
  /** 말 없는 시연 장면을 배속할지. 기본 켬. */
  allowSpeedUp?: boolean;
  /** 가로로 찍힌 클립의 화면이 옆으로 누웠는지 AI 로 확인해 세운다. 기본 켬. */
  autoRotate?: boolean;
  /** 사용자가 준 대본. 있으면 영상 속 말과 맞춰 보고 대본 순서·문장대로 편집한다. */
  script?: string;
  /** 프로젝트의 편집 가이드라인과 레퍼런스 영상 요약(`toPlannerGuide`). AI 편집 계획에서만 반영된다. */
  guide?: PlannerGuide;
  /** 참고 이미지 파일 경로(최대 4장). 줄여서 AI 편집 계획에만 보여 준다. */
  references?: string[];
  /** 다시 편집할 때 사용자가 적은 추가 요청. AI 편집 계획에만 반영된다. */
  instructions?: string;
  /** 사용자가 입력한 템플릿 값(제품명, CTA, 자막 스타일 등). 계획의 기본값보다 우선한다. */
  template?: Partial<Template>;
  onStep?: (step: string) => void;
  /** 진행 중 알려 줄 만한 일(회전 보정 등) */
  onInfo?: (message: string) => void;
};

export type RenderStageOptions = {
  /** 자막·템플릿 합성 단계. 없으면 편집 결과(base)를 그대로 출력한다. */
  compose?: (plan: EditPlan, basePath: string, outPath: string) => Promise<void>;
  /** 컷 편집(`cutStage`)이 만든 자막 없는 영상이 있으면 다시 만들지 않고 자막 합성만 한다. 컷을 고쳤다면 켜지 않는다. */
  reuseBase?: boolean;
  onStep?: (step: string) => void;
};

export type PipelineOptions = PlanStageOptions & RenderStageOptions;

/** 단계 사이에 남기는 파일. 모두 출력 파일 경로에서 확장자를 뺀 이름에 붙는다. */
export function stagePaths(outPath: string) {
  const base = outPath.replace(/\.[^.]+$/, "");
  return {
    plan: `${base}.plan.json`,
    review: `${base}.review.json`,
    transcripts: `${base}.transcripts.json`,
    /** 대본이 있을 때 줄마다 영상에서 찾은 결과. 컷을 고쳐도 자막을 대본 그대로 다시 만들려고 둔다. */
    script: `${base}.script.json`,
    base: `${base}.base.mp4`,
    /** 마지막 수정 요청의 반영 결과 */
    revision: `${base}.revision.json`,
  };
}

/** 검토 화면에 필요한 것: 반복 테이크 묶음과 지금 고른 후보 */
export type ReviewState = { groups: RetakeGroup[]; choices: Record<string, number> };

export type PlanStageResult = {
  plan: EditPlan;
  planPath: string;
  planSource: PlanResult["source"];
  planErrors: string[];
  /** 토킹헤드에서 같은 말을 반복한 곳. 없으면 빈 배열 */
  review: ReviewState;
};

/** 1~2단계: 클립 분석 → 컷 편집 계획. 계획·대본·검토 파일을 쓰고 영상은 만들지 않는다. */
export async function planStage(opts: PlanStageOptions): Promise<PlanStageResult> {
  const {
    type,
    description,
    clipPaths,
    outPath,
    stt = new MockStt(),
    planner = new MockPlanner(),
    describer = new MockFrameDescriber(),
    orientation = new MockOrientationDetector(),
    maxDuration = MAX_DURATION_SEC,
    allowSpeedUp = true,
    autoRotate = true,
    instructions,
    guide,
    references: referencePaths = [],
    script,
    template,
    onStep = () => {},
    onInfo = () => {},
  } = opts;
  if (clipPaths.length === 0) throw new Error("at least one clip is required");

  await mkdir(dirname(outPath), { recursive: true });

  // 음성 인식에 설명과 대본 앞부분을 힌트로 줘 제품명·고유명사를 더 잘 알아듣게 한다(whisper 프롬프트는 짧아야 한다).
  const sttHint = [description, script].filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 300);

  onStep("analyze");
  const analyses: ClipAnalysis[] = [];
  for (const [i, path] of clipPaths.entries()) {
    let clip = await probeClip(path, `clip${i + 1}`);
    // 메타데이터에 회전 정보가 없어도 화면이 옆으로 누운 영상이 있다. 가로 클립만 확인해 비용을 아낀다.
    if (autoRotate && clip.width > clip.height) {
      try {
        const { turn } = await orientation.detect(clip);
        if (turn !== 0) {
          clip = applyTurn(clip, turn);
          onInfo(`${clip.id}: 화면을 시계 방향 ${turn}° 돌려 세웠어요`);
        }
      } catch (err) {
        onInfo(`${clip.id}: 화면 방향 확인에 실패해 그대로 썼어요 (${err instanceof Error ? err.message : err})`);
      }
    }
    const silence = await detectSilence(clip);
    const raw = clip.hasAudio ? await stt.transcribe({ clip, hint: sttHint }) : undefined;
    const transcript = raw && dropSilentWords(raw, clip, silence);
    const frames = needsFrames(type, transcript) ? await describer.describe(clip, description) : undefined;
    analyses.push({ clip, silence, transcript, frames });
  }

  const references = await prepareReferences(referencePaths);

  // 대본이 있으면 영상 속 말과 줄마다 맞춰 본다.
  const transcriptsAll = analyses.flatMap((a) => (a.transcript ? [a.transcript] : []));
  const scriptLines = script ? splitScript(script) : [];
  const scriptMatches =
    scriptLines.length > 0
      ? alignScript(scriptLines, transcriptsAll, new Map(analyses.map((a) => [a.clip.id, a.clip.duration])))
      : [];
  if (scriptMatches.length > 0) {
    const found = scriptMatches.filter((m) => m.matched).length;
    onInfo(`대본 ${scriptMatches.length}줄 중 ${found}줄을 영상에서 찾았어요`);
    // 영상에서 말하지 않은 줄은 넣을 장면이 없다. 어느 줄인지 모두 알린다.
    for (const m of scriptMatches.filter((m) => !m.matched)) {
      onInfo(`영상에서 찾지 못한 대본 ${m.index + 1}번째 줄: "${m.text}"`);
    }
  }

  onStep("plan");
  const result = await planWithFallback(planner, {
    type,
    description,
    analyses,
    maxDuration: Math.min(maxDuration, MAX_DURATION_SEC),
    allowSpeedUp,
    ...(instructions ? { instructions } : {}),
    ...(guide ? { guide } : {}),
    ...(references.length > 0 ? { references } : {}),
    ...(scriptMatches.length > 0 ? { script: scriptMatches } : {}),
  });
  if (instructions && result.source === "fallback") {
    onInfo("추가 요청은 AI 편집 계획에서만 반영돼요. 이번에는 기본 규칙으로 편집해서 반영되지 않았어요");
  }
  if (guide && result.source === "fallback") {
    onInfo("프로젝트 가이드와 레퍼런스는 AI 편집 계획에서만 반영돼요. 이번에는 기본 규칙으로 편집해서 반영되지 않았어요");
  }
  if (references.length > 0 && result.source === "fallback") {
    onInfo("참고 이미지는 AI 편집 계획에서만 반영돼요. 이번에는 기본 규칙으로 편집해서 반영되지 않았어요");
  }

  let plan = template
    ? EditPlan.parse({ ...result.plan, template: { ...result.plan.template, ...template } })
    : result.plan;

  // 말하는 영상은 AI 가 고른 구간 안에 남은 쉼도 걷어 낸다. 제품 시연은 말 없는 장면이 볼거리라 그대로 둔다.
  const spoken = analyses.flatMap((a) => (a.transcript ? [a.transcript] : []));
  if (type !== "product-demo") plan = tightenPlan(plan, analyses, spoken, scriptMatches);

  // 같은 말을 여러 번 한 곳은 기본 선택(마지막 테이크)을 적용해 두고, 사람이 바꿀 수 있게 남긴다.
  const transcripts = analyses.flatMap((a) => (a.transcript ? [a.transcript] : []));
  const durations = new Map(analyses.map((a) => [a.clip.id, a.clip.duration]));
  // 대본이 정한 영상은 줄마다 테이크를 이미 골랐으므로 반복 테이크 검토를 하지 않는다.
  const scripted = scriptMatches.some((m) => m.matched);
  const groups = type === "talking-head" && !scripted ? detectRetakes(transcripts, durations) : [];
  if (groups.length > 0) {
    plan = applyRetakeChoices(plan, groups, {}, transcripts);
    onInfo(`같은 말을 반복한 곳이 ${groups.length}군데 있어요. 어느 테이크를 쓸지 확인해 주세요`);
  }

  const paths = stagePaths(outPath);
  const review: ReviewState = { groups, choices: Object.fromEntries(groups.map((g) => [g.id, g.picked])) };
  await writeFile(paths.plan, JSON.stringify(plan, null, 2));
  await writeFile(paths.transcripts, JSON.stringify(transcripts, null, 2));
  await writeFile(paths.review, JSON.stringify(review, null, 2));
  if (scriptMatches.length > 0) await writeFile(paths.script, JSON.stringify(scriptMatches, null, 2));

  return { plan, planPath: paths.plan, planSource: result.source, planErrors: result.errors, review };
}

/** 검토 결과 반영: 고른 테이크로 컷 구간과 자막을 다시 만들어 계획 파일을 덮어쓴다. */
export async function applyReview(outPath: string, choices: Record<string, number>): Promise<EditPlan> {
  const paths = stagePaths(outPath);
  const plan = EditPlan.parse(JSON.parse(await readFile(paths.plan, "utf8")));
  const review = JSON.parse(await readFile(paths.review, "utf8")) as ReviewState;
  const transcripts = JSON.parse(await readFile(paths.transcripts, "utf8")) as Transcript[];
  for (const g of review.groups) {
    const pick = choices[g.id];
    if (pick !== undefined && !(Number.isInteger(pick) && pick >= 0 && pick < g.candidates.length)) {
      throw new Error(`${g.id}: 후보 ${pick} 가 없습니다`);
    }
  }
  const next = applyRetakeChoices(plan, review.groups, choices, transcripts);
  await writeFile(paths.plan, JSON.stringify(next, null, 2));
  await writeFile(paths.review, JSON.stringify({ ...review, choices: { ...review.choices, ...choices } }, null, 2));
  return next;
}

/** 3~5단계: 계획대로 컷 편집(배속 포함) → 자막·카드 합성. 계획만 읽고 분석 결과는 쓰지 않는다. */
export async function renderStage(plan: EditPlan, outPath: string, opts: RenderStageOptions = {}): Promise<void> {
  const { compose, reuseBase = false, onStep = () => {} } = opts;
  await mkdir(dirname(outPath), { recursive: true });

  const basePath = compose ? stagePaths(outPath).base : outPath;
  if (!(reuseBase && compose && existsSync(basePath))) {
    onStep("edit");
    await runEdit(plan, basePath);
  }

  if (compose) {
    onStep("compose");
    await compose(plan, basePath, outPath);
  }
}

/** 컷 확인용: 자막·카드 없이 컷 편집(배속 포함)만 해서 `stagePaths(outPath).base` 에 쓴다. */
export async function cutStage(plan: EditPlan, outPath: string, opts: { onStep?: (step: string) => void } = {}): Promise<string> {
  const { base } = stagePaths(outPath);
  await mkdir(dirname(outPath), { recursive: true });
  opts.onStep?.("edit");
  await runEdit(plan, base);
  return base;
}

/**
 * 컷 확인에서 사람이 고친 결과 반영. `order` 는 새 타임라인에 넣을 기존 구간 번호(0부터)를 영상 순서대로 적은 것이다.
 * 빠진 번호는 지운 구간, 순서가 다르면 순서를 바꾼 것이다. 컷이 그대로면 자막도 건드리지 않고,
 * 바뀌었으면 자막을 새 컷에 맞춰 대본에서 다시 만든다. 계획 파일을 덮어쓰고 영상은 만들지 않는다.
 */
export async function applyCuts(outPath: string, order: number[]): Promise<EditPlan> {
  const paths = stagePaths(outPath);
  const plan = EditPlan.parse(JSON.parse(await readFile(paths.plan, "utf8")));
  if (order.length === 0) throw new Error("구간을 하나 이상 남겨야 합니다");
  const seen = new Set<number>();
  for (const i of order) {
    if (!Number.isInteger(i) || i < 0 || i >= plan.timeline.length) throw new Error(`구간 ${i} 가 없습니다`);
    if (seen.has(i)) throw new Error(`구간 ${i} 가 두 번 들어 있습니다`);
    seen.add(i);
  }
  if (order.length === plan.timeline.length && order.every((v, i) => v === i)) return plan;

  const timeline = order.map((i) => plan.timeline[i]!);
  const transcripts = JSON.parse(await readFile(paths.transcripts, "utf8")) as Transcript[];
  const script = existsSync(paths.script) ? (JSON.parse(await readFile(paths.script, "utf8")) as ScriptMatch[]) : undefined;
  const next = EditPlan.parse({ ...plan, timeline, captions: captionsForTimeline(plan, timeline, transcripts, script) });
  await writeFile(paths.plan, JSON.stringify(next, null, 2));
  return next;
}

/** 자막 확인에서 사람이 고친 문구. `remove` 면 그 자막을 지운다. 번호는 계획의 자막 순서(0부터). */
export type CaptionEdit = { index: number; text?: string; remove?: boolean };

export async function applyCaptionEdits(outPath: string, edits: CaptionEdit[]): Promise<EditPlan> {
  const paths = stagePaths(outPath);
  const plan = EditPlan.parse(JSON.parse(await readFile(paths.plan, "utf8")));
  const captions = plan.captions.map((c) => ({ ...c }));
  const removed = new Set<number>();
  for (const e of edits) {
    const cap = captions[e.index];
    if (!Number.isInteger(e.index) || !cap) throw new Error(`자막 ${e.index} 가 없습니다`);
    if (e.remove) {
      removed.add(e.index);
      continue;
    }
    if (e.text !== undefined) {
      const text = e.text.trim();
      if (!text) throw new Error(`자막 ${e.index} 문구가 비어 있습니다. 지우려면 삭제를 쓰세요`);
      cap.text = text;
    }
  }
  const next = EditPlan.parse({ ...plan, captions: captions.filter((_, i) => !removed.has(i)) });
  await writeFile(paths.plan, JSON.stringify(next, null, 2));
  return next;
}

/**
 * 완성 영상(`outPath`)에 표시한 수정 요청을 계획에 반영한다. 계획과 반영 결과 파일을 쓰고 영상은 만들지 않는다.
 */
export async function reviseStage(outPath: string, notes: ReviseNote[], reviser: ReviserProvider): Promise<Revision> {
  const paths = stagePaths(outPath);
  const plan = await readPlan(outPath);
  const frames = await Promise.all(notes.map((n) => annotatedFrame(outPath, n)));
  const revision = await revisePlan(reviser, { plan, notes, frames });
  if (revision.changed) await writeFile(paths.plan, JSON.stringify(revision.plan, null, 2));
  const { results, changed, timelineChanged } = revision;
  const { captionPosition = "bottom", captionFont = "pretendard" } = revision.plan.template;
  await writeFile(
    paths.revision,
    JSON.stringify({ results, changed, timelineChanged, captionPosition, captionFont }, null, 2),
  );
  return revision;
}

export async function readPlan(outPath: string): Promise<EditPlan> {
  return EditPlan.parse(JSON.parse(await readFile(stagePaths(outPath).plan, "utf8")));
}

export type PipelineResult = PlanStageResult & { outPath: string };

/** 계획부터 렌더까지 한 번에. 반복 테이크는 기본 선택으로 진행한다. */
export async function runPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const planned = await planStage(opts);
  await renderStage(planned.plan, opts.outPath, {
    ...(opts.compose ? { compose: opts.compose } : {}),
    ...(opts.onStep ? { onStep: opts.onStep } : {}),
  });
  return { ...planned, outPath: opts.outPath };
}
