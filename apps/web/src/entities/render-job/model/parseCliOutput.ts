import type { RenderJob, RenderStep } from './types';

const STEPS: RenderStep[] = ['analyze', 'plan', 'edit', 'compose'];

export type CliPatch = Partial<Pick<RenderJob, 'step' | 'planSource' | 'aiLabel' | 'tokens' | 'reviewCount'>> & {
  /** `notes` 에 덧붙일 안내 한 줄 */
  note?: string;
};

/** `eddi run` 이 한 줄씩 내는 진행 상황을 작업 상태 조각으로 바꾼다. 해당 없는 줄은 undefined. */
export function parseCliLine(line: string): CliPatch | undefined {
  const step = /^\[(\w+)\]$/.exec(line.trim())?.[1];
  if (step && (STEPS as string[]).includes(step)) return { step: step as RenderStep };

  const note = /^참고: (.+)$/.exec(line.trim());
  if (note) return { note: note[1] };

  const review = /^검토: (\d+)$/.exec(line.trim());
  if (review) return { reviewCount: Number(review[1]) };

  const plan = /^계획: .+ \((planner|fallback)\)$/.exec(line.trim());
  if (plan) return { planSource: plan[1] as 'planner' | 'fallback' };

  const ai = /^AI: (.+?) \/ STT:/.exec(line.trim());
  if (ai) return { aiLabel: ai[1] };

  const tokens = /^토큰: 입력 (\d+) \/ 출력 (\d+)/.exec(line.trim());
  if (tokens) return { tokens: { input: Number(tokens[1]), output: Number(tokens[2]) } };

  return undefined;
}
