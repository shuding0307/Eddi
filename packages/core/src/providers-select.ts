import { ClaudeFrameDescriber } from "./claude/frames.js";
import {
  type ClaudeCreate,
  DEFAULT_MODEL,
  type UsageMeter,
  createClaudeFromEnv,
  createUsageMeter,
} from "./claude/client.js";
import { ClaudePlanner } from "./claude/planner.js";
import { MockFrameDescriber, MockPlanner, MockStt } from "./mocks.js";
import type { FrameDescriber, PlannerProvider, SttProvider } from "./providers.js";

export type ProviderSet = {
  kind: "claude" | "mock";
  /** 사람이 읽는 설명 (CLI 출력용) */
  label: string;
  planner: PlannerProvider;
  describer: FrameDescriber;
  /** STT 제공자는 아직 정해지지 않아 항상 mock 이다. */
  stt: SttProvider;
  meter?: UsageMeter;
};

export function hasClaudeCredentials(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
}

/**
 * Anthropic 자격 증명이 있으면 Claude 제공자를, 없으면 mock 을 돌려준다.
 * `create` 를 넘기면 SDK 대신 그 함수로 호출한다(테스트용).
 */
export function createProviders(
  env: NodeJS.ProcessEnv = process.env,
  create?: ClaudeCreate,
): ProviderSet {
  const stt = new MockStt();
  if (!create && !hasClaudeCredentials(env)) {
    return {
      kind: "mock",
      label: "mock (ANTHROPIC_API_KEY 없음)",
      planner: new MockPlanner(),
      describer: new MockFrameDescriber(),
      stt,
    };
  }

  const model = env.EDDI_MODEL || DEFAULT_MODEL;
  const meter = createUsageMeter();
  const opts = { create: create ?? createClaudeFromEnv(), model, meter };
  return {
    kind: "claude",
    label: `claude (${model})`,
    planner: new ClaudePlanner(opts),
    describer: new ClaudeFrameDescriber(opts),
    stt,
    meter,
  };
}
