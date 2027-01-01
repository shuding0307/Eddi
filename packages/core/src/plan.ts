import { isDemoClip } from "./demo.js";
import { fallbackPlan, speechRanges } from "./fallback.js";
import type { ClipAnalysis, PlannerInput, PlannerProvider } from "./providers.js";
import { type ScriptMatch, scriptIssues } from "./script.js";
import { EditPlan, segmentDuration } from "./schema.js";

/** 스키마로는 못 잡는 유형별 규칙 위반. 재시도 때 모델에게 피드백으로 돌려준다. */
export type IssueContext = { analyses: ClipAnalysis[]; allowSpeedUp?: boolean; script?: ScriptMatch[] };

export function typeIssues(plan: EditPlan, ctx?: IssueContext): string[] {
  const issues: string[] = [];
  const first = plan.timeline[0];
  if (plan.type === "reaction" && first && plan.timeline.length >= 2 && segmentDuration(first) > REACTION_HOOK_MAX) {
    issues.push(`reaction: 첫 구간은 ${REACTION_HOOK_MAX}초 이하의 훅이어야 한다 (지금 ${segmentDuration(first).toFixed(1)}초)`);
  }
  const scripted = Boolean(ctx?.script?.some((m) => m.matched));
  // 대본이 정한 영상은 대본에 있는 말만 쓰므로 클립 전체에서 고르게 쓰라는 규칙을 적용하지 않는다.
  if (!(scripted && plan.type === "talking-head")) issues.push(...coverageIssues(plan));
  if (ctx) issues.push(...demoSpeedIssues(plan, ctx), ...unusedClipIssues(plan, ctx));
  if (ctx?.script && scripted) issues.push(...scriptIssues(plan, ctx.script));
  return issues;
}

const REACTION_HOOK_MAX = 5;
/** 20초 넘는 시연 클립은 원본의 이 비율 지점 너머까지는 쓰여야 한다. */
const DEMO_MIN_REACH = 0.6;
const DEMO_LONG_CLIP = 20;

/** 말 없이 긴 시연·사용 화면을 배속이 켜져 있는데 1배속으로만 썼는지 확인한다. */
function demoSpeedIssues(plan: EditPlan, ctx: IssueContext): string[] {
  if (!ctx.allowSpeedUp) return [];
  const issues: string[] = [];
  for (const a of ctx.analyses.filter(isDemoClip)) {
    const used = plan.timeline.filter((s) => s.clipId === a.clip.id);
    if (used.length > 0 && used.every((s) => (s.speed ?? 1) === 1)) {
      issues.push(`${a.clip.id}: 말 없는 시연 화면은 1.5~3배속(speed)으로 빠르게 보여 줘라`);
    }
  }
  return issues;
}

/** 올린 클립이 통째로 빠졌는지 확인한다. 말이 전혀 없는 토킹헤드 클립은 쓸 곳이 없으므로 제외한다. */
function unusedClipIssues(plan: EditPlan, ctx: IssueContext): string[] {
  const used = new Set(plan.timeline.map((s) => s.clipId));
  return ctx.analyses
    .filter((a) => !used.has(a.clip.id))
    .filter((a) => plan.type !== "talking-head" || speechRanges(a).length > 0)
    .map((a) => `${a.clip.id}: 올린 클립이 통째로 빠졌다. 모든 클립에서 최소 한 구간은 써라 (길이가 모자라면 구간을 줄이거나 배속해라)`);
}

/** 유형과 상관없이: 긴 클립의 앞부분만 쓰고 끝내지 않았는지 확인한다. */
function coverageIssues(plan: EditPlan): string[] {
  const issues: string[] = [];
  for (const clip of plan.clips) {
    const used = plan.timeline.filter((s) => s.clipId === clip.id);
    if (used.length === 0 || clip.duration < DEMO_LONG_CLIP) continue;
    const reach = Math.max(...used.map((s) => s.end)) / clip.duration;
    if (reach < DEMO_MIN_REACH) {
      issues.push(
        `${clip.id}(${clip.duration.toFixed(0)}초)는 앞부분(${(reach * 100).toFixed(0)}% 지점까지)만 쓰였다. 클립 전체에서 장면을 골고루 뽑아라`,
      );
    }
  }
  return issues;
}

export type PlanResult = {
  plan: EditPlan;
  source: "planner" | "fallback";
  attempts: number;
  errors: string[];
};

/**
 * Planner 출력을 스키마로 검증하고, 실패하면 재시도한 뒤 규칙 기반 계획으로 되돌린다.
 * 영상 렌더 전에 항상 유효한 EditPlan 하나를 보장한다.
 */
export async function planWithFallback(
  planner: PlannerProvider,
  input: PlannerInput,
  maxAttempts = 3,
): Promise<PlanResult> {
  const errors: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const raw = await planner.plan(errors.length > 0 ? { ...input, feedback: [...errors] } : input);
      const parsed = EditPlan.safeParse(raw);
      if (parsed.success) {
        const issues = typeIssues(parsed.data, {
          analyses: input.analyses,
          allowSpeedUp: input.allowSpeedUp,
          ...(input.script ? { script: input.script } : {}),
        });
        if (issues.length === 0) return { plan: parsed.data, source: "planner", attempts: attempt, errors };
        errors.push(`attempt ${attempt}: ${issues.join("; ")}`);
        continue;
      }
      errors.push(
        `attempt ${attempt}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
    } catch (err) {
      errors.push(`attempt ${attempt}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { plan: fallbackPlan(input), source: "fallback", attempts: maxAttempts, errors };
}
