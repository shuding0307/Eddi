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
import { type EditPlan, MAX_DURATION_SEC, type VideoType } from "./schema.js";

export type PipelineOptions = {
  type: VideoType;
  description: string;
  clipPaths: string[];
  outPath: string;
  stt?: SttProvider;
  planner?: PlannerProvider;
  describer?: FrameDescriber;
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
    const transcript = clip.hasAudio ? await stt.transcribe({ clip, hint: description }) : undefined;
    // 대본이 없는 클립만 프레임 이해를 호출해 비용을 아낀다.
    const frames = transcript?.text ? undefined : await describer.describe(clip);
    analyses.push({ clip, silence, transcript, frames });
  }

  onStep("plan");
  const result = await planWithFallback(planner, {
    type,
    description,
    analyses,
    maxDuration: MAX_DURATION_SEC,
  });

  const planPath = outPath.replace(/\.[^.]+$/, "") + ".plan.json";
  await writeFile(planPath, JSON.stringify(result.plan, null, 2));

  onStep("edit");
  const basePath = compose ? outPath.replace(/\.[^.]+$/, "") + ".base.mp4" : outPath;
  await runEdit(result.plan, basePath);

  if (compose) {
    onStep("compose");
    await compose(result.plan, basePath, outPath);
  }

  return {
    plan: result.plan,
    planPath,
    outPath,
    planSource: result.source,
    planErrors: result.errors,
  };
}
