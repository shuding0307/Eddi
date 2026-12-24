import Anthropic from "@anthropic-ai/sdk";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** 필요한 응답 필드만 좁혀 둔 타입. fake client 로 테스트할 수 있게 SDK 타입 전체를 노출하지 않는다. */
export type ClaudeResponse = {
  content: { type: string; text?: string }[];
  stop_reason: string | null;
  usage?: { input_tokens: number; output_tokens: number };
};

export type ClaudeRequest = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
export type ClaudeCreate = (req: ClaudeRequest) => Promise<ClaudeResponse>;

export type UsageEntry = { label: string; inputTokens: number; outputTokens: number };

export type UsageMeter = {
  record(label: string, usage: ClaudeResponse["usage"]): void;
  entries(): UsageEntry[];
  total(): { inputTokens: number; outputTokens: number; calls: number };
};

export function createUsageMeter(): UsageMeter {
  const list: UsageEntry[] = [];
  return {
    record(label, usage) {
      if (!usage) return;
      list.push({ label, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens });
    },
    entries: () => [...list],
    total: () => ({
      inputTokens: list.reduce((n, e) => n + e.inputTokens, 0),
      outputTokens: list.reduce((n, e) => n + e.outputTokens, 0),
      calls: list.length,
    }),
  };
}

export type ClaudeOptions = {
  create: ClaudeCreate;
  model?: string;
  meter?: UsageMeter;
  /** 정책 거절 시 서버가 대체 모델로 다시 실행하게 한다. 기본 켜짐. */
  fallback?: boolean;
};

/** 호출 공통 처리: 모델, 서버 측 fallback, 사용량 기록, 정상 종료가 아니면 오류. */
export async function callClaude(
  opts: ClaudeOptions,
  label: string,
  req: Omit<ClaudeRequest, "model">,
): Promise<ClaudeResponse> {
  const { create, model = DEFAULT_MODEL, meter, fallback = true } = opts;
  const request: ClaudeRequest = fallback
    ? { ...req, model, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }
    : { ...req, model };
  const response = await create(request);
  meter?.record(label, response.usage);
  if (response.stop_reason !== "end_turn") {
    throw new Error(`claude ${label} stopped with ${response.stop_reason}`);
  }
  return response;
}

export function textOf(response: ClaudeResponse): string {
  return response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");
}

/** 환경 변수의 자격 증명으로 SDK 클라이언트를 만든다. */
export function createClaudeFromEnv(): ClaudeCreate {
  const client = new Anthropic();
  return (req) => client.beta.messages.create(req);
}
