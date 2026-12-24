import { fallbackPlan } from "./fallback.js";
import type { PlannerInput, PlannerProvider } from "./providers.js";
import { EditPlan, segmentDuration } from "./schema.js";

/** 스키마로는 못 잡는 유형별 규칙 위반. 재시도 때 모델에게 피드백으로 돌려준다. */
export function typeIssues(plan: EditPlan): string[] {
  const issues: string[] = [];
  const first = plan.timeline[0];
  if (plan.type === "reaction" && first && plan.timeline.length >= 2 && segmentDuration(first) > REACTION_HOOK_MAX) {
    issues.push(`reaction: 첫 구간은 ${REACTION_HOOK_MAX}초 이하의 훅이어야 한다 (지금 ${segmentDuration(first).toFixed(1)}초)`);
  }
  return issues;
}

const REACTION_HOOK_MAX = 5;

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
        const issues = typeIssues(parsed.data);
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
