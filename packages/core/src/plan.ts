import { fallbackPlan } from "./fallback.js";
import type { PlannerInput, PlannerProvider } from "./providers.js";
import { EditPlan } from "./schema.js";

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
        return { plan: parsed.data, source: "planner", attempts: attempt, errors };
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
