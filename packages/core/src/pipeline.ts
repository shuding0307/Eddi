import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { detectSilence, probeClip } from "./analyze.js";
import { runEdit } from "./edit.js";
import { MockFrameDescriber, MockPlanner, MockStt } from "./mocks.js";
import { type PlanResult, planWithFallback } from "./plan.js";
import type {
  ClipAnalysis,
  FrameDescriber,
  PlannerProvider,
  SttProvider,
} from "./providers.js";
import { EditPlan, MAX_DURATION_SEC, type Template, type VideoType } from "./schema.js";
import { dropSilentWords } from "./transcript.js";

export type PipelineOptions = {
  type: VideoType;
  description: string;
  clipPaths: string[];
  outPath: string;
  stt?: SttProvider;
  planner?: PlannerProvider;
  describer?: FrameDescriber;
  /** 사용자가 입력한 템플릿 값(제품명, CTA, 자막 스타일 등). 계획의 기본값보다 우선한다. */
  template?: Partial<Template>;
  /** 자막·템플릿 합성 단계. 없으면 편집 결과(base)를 그대로 출력한다. */
  compose?: (plan: EditPlan, basePath: string, outPath: string) => Promise<void>;
  onStep?: (step: string) => void;
};

export type PipelineResult = {
  plan: EditPlan;
  planPath: string;
  outPath: string;
  planSource: PlanResult["source"];
  planErrors: string[];
};

export async function runPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const {
    type,
    description,
    clipPaths,
    outPath,
    stt = new MockStt(),
    planner = new MockPlanner(),
    describer = new MockFrameDescriber(),
    template,
    compose,
    onStep = () => {},
  } = opts;
  if (clipPaths.length === 0) throw new Error("at least one clip is required");

  await mkdir(dirname(outPath), { recursive: true });

  onStep("analyze");
  const analyses: ClipAnalysis[] = [];
  for (const [i, path] of clipPaths.entries()) {
    const clip = await probeClip(path, `clip${i + 1}`);
    const silence = await detectSilence(clip);
    const raw = clip.hasAudio ? await stt.transcribe({ clip, hint: description }) : undefined;
    const transcript = raw && dropSilentWords(raw, clip, silence);
    // 대본이 없는 클립만 프레임 이해를 호출해 비용을 아낀다.
    const frames = transcript?.text ? undefined : await describer.describe(clip, description);
    analyses.push({ clip, silence, transcript, frames });
  }

  onStep("plan");
  const result = await planWithFallback(planner, {
    type,
    description,
    analyses,
    maxDuration: MAX_DURATION_SEC,
  });

  const plan = template
    ? EditPlan.parse({ ...result.plan, template: { ...result.plan.template, ...template } })
    : result.plan;

  const planPath = outPath.replace(/\.[^.]+$/, "") + ".plan.json";
  await writeFile(planPath, JSON.stringify(plan, null, 2));

  onStep("edit");
  const basePath = compose ? outPath.replace(/\.[^.]+$/, "") + ".base.mp4" : outPath;
  await runEdit(plan, basePath);

  if (compose) {
    onStep("compose");
    await compose(plan, basePath, outPath);
  }

  return {
    plan,
    planPath,
    outPath,
    planSource: result.source,
    planErrors: result.errors,
  };
}
