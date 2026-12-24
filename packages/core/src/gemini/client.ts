import { GoogleGenAI } from "@google/genai";
import { type UsageMeter } from "../claude/client.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

export type GeminiRequest = {
  model: string;
  contents: { role: "user"; parts: GeminiPart[] }[];
  config?: {
    systemInstruction?: string;
    maxOutputTokens?: number;
    responseMimeType?: string;
    responseJsonSchema?: unknown;
  };
};

/** 필요한 응답 필드만 좁혀 둔 타입. fake client 로 테스트할 수 있게 SDK 타입 전체를 노출하지 않는다. */
export type GeminiResponse = {
  text?: string;
  candidates?: { finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
};

export type GeminiCreate = (req: GeminiRequest) => Promise<GeminiResponse>;

export type GeminiOptions = {
  create: GeminiCreate;
  model?: string;
  meter?: UsageMeter;
};

/** 호출 공통 처리: 모델, 사용량 기록(생각 토큰은 출력으로 합산), 차단·비정상 종료면 오류. */
export async function callGemini(
  opts: GeminiOptions,
  label: string,
  req: Omit<GeminiRequest, "model">,
): Promise<string> {
  const { create, model = DEFAULT_GEMINI_MODEL, meter } = opts;
  const response = await create({ ...req, model });

  const u = response.usageMetadata;
  if (u) {
    meter?.record(label, {
      input_tokens: u.promptTokenCount ?? 0,
      output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    });
  }
  if (response.promptFeedback?.blockReason) {
    throw new Error(`gemini ${label} blocked: ${response.promptFeedback.blockReason}`);
  }
  const finish = response.candidates?.[0]?.finishReason;
  if (finish && finish !== "STOP") throw new Error(`gemini ${label} stopped with ${finish}`);
  if (!response.text) throw new Error(`gemini ${label} returned no text`);
  return response.text;
}

export function hasGeminiCredentials(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.GEMINI_API_KEY || env.GOOGLE_API_KEY);
}

/** 환경 변수의 API 키로 SDK 클라이언트를 만든다. */
export function createGeminiFromEnv(env: NodeJS.ProcessEnv = process.env): GeminiCreate {
  const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY });
  return (req) => ai.models.generateContent(req);
}
