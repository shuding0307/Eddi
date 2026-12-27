import { execFile } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, buildUserPrompt, plannerImages } from "../src/claude/planner.js";
import { type GeminiRequest } from "../src/gemini/client.js";
import { GeminiPlanner } from "../src/gemini/planner.js";
import { GeminiReferenceAnalyzer } from "../src/gemini/reference.js";
import { MockReferenceAnalyzer } from "../src/mocks.js";
import {
  MAX_GUIDELINE_CHARS,
  MAX_PROJECT_REFERENCES,
  ProjectGuide,
  addReference,
  createProject,
  loadProject,
  projectDefaults,
  removeReference,
  toPlannerGuide,
} from "../src/project.js";
import type { PlannerInput } from "../src/providers.js";
import { MAX_DURATION_SEC } from "../src/schema.js";

const exec = promisify(execFile);

describe("ProjectGuide", () => {
  it("가이드라인 글자 수 상한과 템플릿 기본값을 검증한다", () => {
    const base = { version: 1, name: "A사", type: "talking-head", references: [] };
    expect(ProjectGuide.parse({ ...base, guidelines: "짧게" }).template).toEqual({});
    expect(ProjectGuide.safeParse({ ...base, guidelines: "가".repeat(MAX_GUIDELINE_CHARS + 1) }).success).toBe(false);
    expect(ProjectGuide.safeParse({ ...base, guidelines: "", maxDuration: MAX_DURATION_SEC + 1 }).success).toBe(false);
  });
});

describe.skipIf(process.platform !== "darwin")("프로젝트 폴더와 레퍼런스 영상", () => {
  const root = mkdtempSync(join(tmpdir(), "eddi-project-"));
  const video = join(root, "ref.mp4");

  const makeVideo = async () => {
    // 색이 다른 1초짜리 장면 3개를 이어 붙여 컷 전환이 2번 있는 영상
    await exec("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "color=c=red:s=270x480:r=15:d=1",
      "-f", "lavfi", "-i", "color=c=blue:s=270x480:r=15:d=1",
      "-f", "lavfi", "-i", "color=c=green:s=270x480:r=15:d=1",
      "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0",
      "-pix_fmt", "yuv420p", video,
    ]);
  };

  it("레퍼런스를 올리면 컷 수·평균 컷 길이·대표 프레임이 저장되고 다시 불러온다", async () => {
    await makeVideo();
    const dir = join(root, "p1");
    await createProject(dir, { name: "A사 후기", type: "talking-head", guidelines: "존댓말, 15초" });
    const ref = await addReference(dir, video, new MockReferenceAnalyzer(), "예시");

    expect(ref).toMatchObject({ id: "ref1", name: "예시", cuts: 2, structure: "" });
    expect(ref.avgCutSec).toBeCloseTo(1, 0);
    expect(ref.frames).toHaveLength(4);
    expect(existsSync(join(dir, ref.frames[0]!))).toBe(true);

    const loaded = await loadProject(dir);
    expect(loaded.guide.references).toHaveLength(1);
    expect(loaded.frames).toHaveLength(4);
    const guide = toPlannerGuide(loaded);
    expect(guide.references[0]).not.toHaveProperty("frames");
    expect(guide.references[0]).not.toHaveProperty("id");
    expect(guide.frames).toHaveLength(4);
  }, 60_000);

  it("레퍼런스는 개수 상한이 있고 지우면 프레임 파일도 지워진다", async () => {
    await makeVideo();
    const dir = join(root, "p2");
    await createProject(dir, { name: "B사", type: "reaction" });
    for (let i = 0; i < MAX_PROJECT_REFERENCES; i++) await addReference(dir, video, new MockReferenceAnalyzer());
    await expect(addReference(dir, video, new MockReferenceAnalyzer())).rejects.toThrow(/개까지/);

    const { guide } = await loadProject(dir);
    const frame = join(dir, guide.references[1]!.frames[0]!);
    await removeReference(dir, "ref2");
    expect(existsSync(frame)).toBe(false);
    // 지운 id 는 비워지므로 다음 레퍼런스가 그 id 를 다시 쓴다
    expect((await addReference(dir, video, new MockReferenceAnalyzer())).id).toBe("ref2");
    await expect(removeReference(dir, "nope")).rejects.toThrow(/없어요/);
  }, 120_000);

  it("없는 프로젝트 폴더는 알아보기 쉬운 오류", async () => {
    await expect(loadProject(join(root, "none"))).rejects.toThrow(/프로젝트를 찾을 수 없어요/);
  });
});

describe("projectDefaults", () => {
  it("유형·길이·템플릿 기본값을 돌려준다", () => {
    const guide = ProjectGuide.parse({
      version: 1, name: "A", type: "product-demo", guidelines: "", references: [],
      maxDuration: 30, template: { subtitleStyle: "box", cta: "링크 확인" },
    });
    expect(projectDefaults(guide)).toEqual({
      type: "product-demo", maxDuration: 30, template: { subtitleStyle: "box", cta: "링크 확인" },
    });
  });
});

describe("편집 계획에 가이드 넣기", () => {
  const guide = {
    name: "A사 후기",
    guidelines: "존댓말로, 훅은 질문으로",
    references: [
      { name: "예시", duration: 20, cuts: 9, avgCutSec: 2, structure: "질문 훅 후 사용 장면", pacing: "빠름", captions: "중앙 큰 글씨", tone: "친근한 존댓말" },
    ],
    frames: [{ mimeType: "image/jpeg" as const, data: "R1" }, { mimeType: "image/jpeg" as const, data: "R2" }],
  };
  const input = (extra: Partial<PlannerInput> = {}): PlannerInput => ({
    type: "talking-head",
    description: "",
    analyses: [],
    maxDuration: 30,
    ...extra,
  });

  it("프롬프트에 가이드와 레퍼런스 요약이 들어가고 없으면 항목이 없다", () => {
    const text = buildUserPrompt(input({ guide }));
    expect(text).toContain("존댓말로, 훅은 질문으로");
    expect(text).toContain('"avgCutSec": 2');
    expect(text).toContain('"referenceFrames": 2');
    expect(buildUserPrompt(input())).not.toContain("projectGuide");
    expect(buildSystemPrompt("talking-head")).toContain("instructions > projectGuide");
  });

  it("레퍼런스 프레임이 사용자 참고 이미지보다 앞에 붙는다", () => {
    const user = { mimeType: "image/jpeg" as const, data: "U1" };
    expect(plannerImages(input({ guide, references: [user] })).map((i) => i.data)).toEqual(["R1", "R2", "U1"]);
    expect(plannerImages(input())).toEqual([]);
  });

  it("Gemini 요청에 프레임이 이미지 파트로 붙는다", async () => {
    const calls: GeminiRequest[] = [];
    const planner = new GeminiPlanner({
      create: async (req) => {
        calls.push(req);
        return {
          text: JSON.stringify({
            timeline: [], corrections: [], emphasis: [], subtitleStyle: "clean",
            productName: "", cta: "", hookText: "", reasoning: "",
          }),
          candidates: [{ finishReason: "STOP" }],
        };
      },
    });
    await planner.plan(input({ guide })).catch(() => {}); // 빈 timeline 조립 결과는 검증 대상이 아니다
    const parts = (calls[0]!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(parts.filter((p) => "inlineData" in p)).toHaveLength(2);
  });
});

describe("GeminiReferenceAnalyzer", () => {
  const clip = { id: "reference", path: "r.mp4", duration: 20, width: 1080, height: 1920, rotation: 0, hasAudio: true };
  const out = { structure: "질문 훅", pacing: "빠름", captions: "중앙", tone: "존댓말" };

  it("영상을 인라인으로 보내고 구조화된 요약을 돌려준다", async () => {
    const calls: GeminiRequest[] = [];
    const analyzer = new GeminiReferenceAnalyzer(
      {
        create: async (req) => {
          calls.push(req);
          return { text: JSON.stringify(out), candidates: [{ finishReason: "STOP" }] };
        },
      },
      async () => Buffer.from("video"),
    );
    expect(await analyzer.analyze({ clip, frames: [], cuts: 9, avgCutSec: 2 })).toEqual(out);
    const parts = (calls[0]!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(parts[0]).toEqual({ inlineData: { mimeType: "video/mp4", data: Buffer.from("video").toString("base64") } });
    expect(String(parts[1]!.text)).toContain("컷 전환 9회");
    expect(calls[0]!.config!.responseJsonSchema).toBeTruthy();
  });

  it("영상이 너무 크면 호출하지 않고 오류", async () => {
    let called = false;
    const analyzer = new GeminiReferenceAnalyzer(
      { create: async () => ((called = true), { text: "{}" }) },
      async () => Buffer.alloc(19 * 1024 * 1024),
    );
    await expect(analyzer.analyze({ clip, frames: [], cuts: 0, avgCutSec: 1 })).rejects.toThrow(/너무 커서/);
    expect(called).toBe(false);
  });
});
