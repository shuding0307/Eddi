import { describe, expect, it } from "vitest";
import { loadDotEnv } from "../src/env.js";
import { createUsageMeter } from "../src/claude/client.js";
import {
  DEFAULT_GEMINI_MODEL,
  type GeminiRequest,
  type GeminiResponse,
  callGemini,
} from "../src/gemini/client.js";
import { GeminiFrameDescriber } from "../src/gemini/frames.js";
import { GeminiPlanner } from "../src/gemini/planner.js";
import { planWithFallback } from "../src/plan.js";
import type { ClipAnalysis, PlannerInput } from "../src/providers.js";
import { createProviders } from "../src/providers-select.js";
import { MAX_DURATION_SEC } from "../src/schema.js";

loadDotEnv();

const clip = (id: string, duration: number) => ({
  id,
  path: `${id}.mp4`,
  duration,
  width: 1920,
  height: 1080,
  rotation: 0,
  hasAudio: true,
});

const analyses = (): ClipAnalysis[] => [
  {
    clip: clip("a", 12),
    silence: [{ start: 0, end: 1.8 }],
    transcript: {
      clipId: "a",
      language: "ko",
      text: "안녕하세요 보조배더리",
      words: [
        { text: "안녕하세요", start: 2, end: 2.6 },
        { text: "보조배더리", start: 2.7, end: 3.4 },
      ],
    },
  },
];

const input = (extra: Partial<PlannerInput> = {}): PlannerInput => ({
  type: "product-demo",
  description: "보조배터리 리뷰",
  analyses: analyses(),
  maxDuration: MAX_DURATION_SEC,
  ...extra,
});

const out = JSON.stringify({
  timeline: [{ clipId: "a", start: 1.85, end: 5, speed: 1 }],
  corrections: [{ from: "보조배더리", to: "보조배터리" }],
  emphasis: ["보조배터리"],
  subtitleStyle: "clean",
  productName: "스마트 보조배터리",
  cta: "",
  hookText: "",
  reasoning: "t",
});

const reply = (text: string, extra: Partial<GeminiResponse> = {}): GeminiResponse => ({
  text,
  candidates: [{ finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40, thoughtsTokenCount: 60 },
  ...extra,
});

function fake(...replies: (GeminiResponse | Error)[]) {
  const calls: GeminiRequest[] = [];
  return {
    calls,
    create: async (req: GeminiRequest) => {
      calls.push(req);
      const r = replies[Math.min(calls.length - 1, replies.length - 1)]!;
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

describe("callGemini", () => {
  it("모델 기본값을 쓰고 생각 토큰을 출력에 합산해 기록한다", async () => {
    const f = fake(reply("x"));
    const meter = createUsageMeter();
    await callGemini({ create: f.create, meter }, "t", { contents: [] });
    expect(f.calls[0]!.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(meter.total()).toEqual({ inputTokens: 100, outputTokens: 100, calls: 1 });
  });

  it("차단·비정상 종료·빈 응답은 오류", async () => {
    const run = (r: GeminiResponse) => callGemini({ create: fake(r).create }, "t", { contents: [] });
    await expect(run({ promptFeedback: { blockReason: "SAFETY" } })).rejects.toThrow(/blocked/);
    await expect(run(reply("x", { candidates: [{ finishReason: "MAX_TOKENS" }] }))).rejects.toThrow(/MAX_TOKENS/);
    await expect(run({ candidates: [{ finishReason: "STOP" }] })).rejects.toThrow(/no text/);
  });
});

describe("GeminiPlanner", () => {
  it("구조화 출력으로 요청하고 유효한 EditPlan 으로 조립한다", async () => {
    const f = fake(reply(out));
    const r = await planWithFallback(new GeminiPlanner({ create: f.create }), input());
    expect(r.source).toBe("planner");
    expect(r.plan.template.productName).toBe("스마트 보조배터리");
    expect(r.plan.captions.map((c) => c.text).join(" ")).toContain("보조배터리");
    const cfg = f.calls[0]!.config!;
    expect(cfg.responseMimeType).toBe("application/json");
    expect(cfg.responseJsonSchema).toBeTruthy();
    expect(cfg.systemInstruction).toContain("제품 시연");
  });

  it("참고 이미지는 요청에 이미지 파트로 붙고 프롬프트가 장수를 알려 준다", async () => {
    const f = fake(reply(out));
    await new GeminiPlanner({ create: f.create }).plan(
      input({ references: [{ mimeType: "image/jpeg", data: "QUJD" }, { mimeType: "image/jpeg", data: "REVG" }] }),
    );
    const parts = (f.calls[0]!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(parts.filter((p) => "inlineData" in p)).toHaveLength(2);
    expect(parts.at(-1)).toHaveProperty("text");
    expect(String(parts.at(-1)!.text)).toContain('"referenceImages": 2');
    expect(f.calls[0]!.config!.systemInstruction).toContain("referenceImages");

    // 이미지가 없으면 텍스트 파트 하나뿐이고 장수 항목도 없다.
    const g = fake(reply(out));
    await new GeminiPlanner({ create: g.create }).plan(input());
    const plain = (g.calls[0]!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(plain).toHaveLength(1);
    expect(String(plain[0]!.text)).not.toContain("referenceImages");
  });

  it("잘못된 JSON 이면 재시도하고 오류를 피드백으로 넘긴다", async () => {
    const f = fake(reply("not json"), reply(out));
    const r = await planWithFallback(new GeminiPlanner({ create: f.create }), input());
    expect(r.source).toBe("planner");
    expect(r.attempts).toBe(2);
    expect(JSON.stringify(f.calls[1]!.contents)).toContain("검증 오류");
  });

  it("계속 실패하면 규칙 기반 계획으로 되돌린다", async () => {
    const f = fake(new Error("500"));
    const r = await planWithFallback(new GeminiPlanner({ create: f.create }), input());
    expect(r.source).toBe("fallback");
    expect(f.calls).toHaveLength(3);
  });
});

describe("GeminiFrameDescriber", () => {
  it("프레임을 inlineData 로 보내고 요약을 돌려준다", async () => {
    const f = fake(reply("  제품을 손에 든 장면  "));
    const d = new GeminiFrameDescriber({ create: f.create }, async () => [Buffer.from("a"), Buffer.from("b")]);
    const r = await d.describe(clip("b", 6), "보조배터리");
    expect(r).toEqual({ clipId: "b", summary: "제품을 손에 든 장면" });
    const parts = f.calls[0]!.contents[0]!.parts;
    expect(parts.filter((p) => "inlineData" in p)).toHaveLength(2);
  });

  it("프레임이 없으면 오류", async () => {
    const d = new GeminiFrameDescriber({ create: fake(reply("x")).create }, async () => []);
    await expect(d.describe(clip("b", 6))).rejects.toThrow(/no frames/);
  });
});

describe("createProviders (Gemini)", () => {
  const noWhisper = { EDDI_WHISPER_MODEL: "/nonexistent" };

  it("GEMINI_API_KEY 가 있으면 Gemini 를 우선한다", () => {
    const p = createProviders({ ...noWhisper, GEMINI_API_KEY: "k", ANTHROPIC_API_KEY: "a" }, undefined, fake(reply("x")).create);
    expect(p.kind).toBe("gemini");
    expect(p.label).toBe(`gemini (${DEFAULT_GEMINI_MODEL})`);
  });

  it("EDDI_MODEL 로 모델을 바꾼다", () => {
    const p = createProviders({ ...noWhisper, GEMINI_API_KEY: "k", EDDI_MODEL: "gemini-3.5-flash-lite" }, undefined, fake(reply("x")).create);
    expect(p.label).toBe("gemini (gemini-3.5-flash-lite)");
  });

  it("키가 없으면 mock", () => {
    expect(createProviders(noWhisper).kind).toBe("mock");
  });
});

describe.skipIf(!process.env.GEMINI_API_KEY)("live Gemini (GEMINI_API_KEY 필요)", () => {
  it("실제 호출로 유효한 EditPlan 을 만든다", async () => {
    const p = createProviders(process.env);
    expect(p.kind).toBe("gemini");
    const r = await planWithFallback(p.planner, input(), 1);
    console.log("live plan:", r.source, r.errors, p.meter?.total());
    expect(r.source).toBe("planner");
  }, 120_000);
});
