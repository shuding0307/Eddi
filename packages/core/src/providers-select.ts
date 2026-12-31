import { ClaudeFrameDescriber } from "./claude/frames.js";
import {
  type ClaudeCreate,
  DEFAULT_MODEL,
  type UsageMeter,
  createClaudeFromEnv,
  createUsageMeter,
} from "./claude/client.js";
import { ClaudePlanner } from "./claude/planner.js";
import { ClaudeReviser } from "./claude/reviser.js";
import { MockReviser, type ReviserProvider } from "./revise.js";
import { DEFAULT_WHISPER_MODEL, WhisperCppStt, whisperCppAvailable } from "./stt/whisper-cpp.js";
import {
  DEFAULT_GEMINI_MODEL,
  type GeminiCreate,
  createGeminiFromEnv,
  hasGeminiCredentials,
} from "./gemini/client.js";
import { GeminiFrameDescriber } from "./gemini/frames.js";
import { GeminiOrientationDetector } from "./gemini/orientation.js";
import { GeminiPlanner } from "./gemini/planner.js";
import { GeminiReferenceAnalyzer } from "./gemini/reference.js";
import { GeminiReviser } from "./gemini/reviser.js";
import {
  MockFrameDescriber,
  MockOrientationDetector,
  MockPlanner,
  MockReferenceAnalyzer,
  MockStt,
} from "./mocks.js";
import type {
  FrameDescriber,
  OrientationDetector,
  PlannerProvider,
  ReferenceAnalyzer,
  SttProvider,
} from "./providers.js";

export type ProviderSet = {
  kind: "gemini" | "claude" | "mock";
  /** 사람이 읽는 설명 (CLI 출력용) */
  label: string;
  planner: PlannerProvider;
  describer: FrameDescriber;
  /** 화면 방향 감지. Claude 구현은 아직 없어 Gemini 가 아니면 항상 "돌릴 필요 없음". */
  orientation: OrientationDetector;
  /** 레퍼런스 영상 분석. 영상을 볼 수 있는 Gemini 만 서술 요약을 만들고, 나머지는 측정값만 남긴다. */
  referenceAnalyzer: ReferenceAnalyzer;
  /** 화면에 표시한 수정 요청을 반영한다 */
  reviser: ReviserProvider;
  stt: SttProvider;
  sttLabel: string;
  meter?: UsageMeter;
};

export function hasClaudeCredentials(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
}

/**
 * Gemini 키가 있으면 Gemini, 없고 Anthropic 자격 증명이 있으면 Claude, 둘 다 없으면 mock.
 * `create`·`createGemini` 를 넘기면 SDK 대신 그 함수로 호출한다(테스트용).
 */
export function createProviders(
  env: NodeJS.ProcessEnv = process.env,
  create?: ClaudeCreate,
  createGemini?: GeminiCreate,
): ProviderSet {
  const model_ = env.EDDI_WHISPER_MODEL || DEFAULT_WHISPER_MODEL;
  const local = whisperCppAvailable({ model: model_ });
  const stt: SttProvider = local ? new WhisperCppStt({ model: model_ }) : new MockStt();
  const sttLabel = local ? "whisper.cpp (local)" : "mock (whisper 모델 없음)";
  if (createGemini || (!create && hasGeminiCredentials(env))) {
    const model = env.EDDI_MODEL || DEFAULT_GEMINI_MODEL;
    const meter = createUsageMeter();
    const opts = { create: createGemini ?? createGeminiFromEnv(env), model, meter };
    return {
      kind: "gemini",
      label: `gemini (${model})`,
      planner: new GeminiPlanner(opts),
      reviser: new GeminiReviser(opts),
      describer: new GeminiFrameDescriber(opts),
      orientation: new GeminiOrientationDetector(opts),
      referenceAnalyzer: new GeminiReferenceAnalyzer(opts),
      stt,
      sttLabel,
      meter,
    };
  }
  if (!create && !hasClaudeCredentials(env)) {
    return {
      kind: "mock",
      label: "mock (GEMINI_API_KEY·ANTHROPIC_API_KEY 없음)",
      planner: new MockPlanner(),
      reviser: new MockReviser(),
      describer: new MockFrameDescriber(),
      orientation: new MockOrientationDetector(),
      referenceAnalyzer: new MockReferenceAnalyzer(),
      stt,
      sttLabel,
    };
  }

  const model = env.EDDI_MODEL || DEFAULT_MODEL;
  const meter = createUsageMeter();
  const opts = { create: create ?? createClaudeFromEnv(), model, meter };
  return {
    kind: "claude",
    label: `claude (${model})`,
    planner: new ClaudePlanner(opts),
    reviser: new ClaudeReviser(opts),
    describer: new ClaudeFrameDescriber(opts),
    orientation: new MockOrientationDetector(),
    referenceAnalyzer: new MockReferenceAnalyzer(),
    stt,
    sttLabel,
    meter,
  };
}
