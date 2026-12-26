import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { beforeAll, describe, expect, it } from "vitest";
import { probeClip } from "../src/analyze.js";
import {
  buildOverlayArgs,
  composeVideo,
  renderCaptionPng,
  wrapWords,
} from "../src/compose.js";
import { runEdit } from "../src/edit.js";
import type { EditPlan } from "../src/schema.js";
import { makeFixtures } from "../scripts/make-fixtures.js";

const exec = promisify(execFile);

describe("wrapWords", () => {
  const measure = (s: string) => s.length * 10;

  it("wraps on spaces within the width", () => {
    expect(wrapWords(["aaaa", "bbbb", "cccc"], measure, 90)).toEqual([["aaaa", "bbbb"], ["cccc"]]);
  });

  it("breaks a single word that is too long", () => {
    const lines = wrapWords(["가나다라마바사아자차"], measure, 50);
    expect(lines.flat()).toEqual(["가나다라마", "바사아자차"]);
  });

  it("returns no lines for no words", () => {
    expect(wrapWords([], measure, 100)).toEqual([]);
  });
});

describe("renderCaptionPng", () => {
  it.each(["clean", "bold-highlight", "box"] as const)("draws visible pixels for %s", async (style) => {
    const img = await loadImage(renderCaptionPng({ text: "안녕하세요 오늘은 보조배터리", emphasis: ["보조배터리"] }, style));
    expect(img.width).toBe(1080);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.width, img.height).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) opaque++;
    expect(opaque).toBeGreaterThan(2000);
  });
});

describe("buildOverlayArgs", () => {
  it("chains overlays with time-windowed enable expressions", () => {
    const args = buildOverlayArgs(
      "base.mp4",
      [
        { png: "a.png", start: 1, end: 2.5, y: 1260, height: 420 },
        { png: "b.png", start: 3, end: 4, y: 760, height: 420 },
      ],
      "out.mp4",
    );
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("[0:v][1:v]overlay=0:1260:enable='between(t,1.000,2.500)'[v1]");
    expect(graph).toContain("[v1][2:v]overlay=0:760:enable='between(t,3.000,4.000)'[v2]");
    expect(args).toContain("[v2]");
    expect(args.at(-1)).toBe("out.mp4");
  });
});

async function frameDiff(a: string, b: string, t: number, y0: number, y1: number): Promise<number> {
  const grab = async (file: string) => {
    const out = join(tmpdir(), `eddi-frame-${Math.random().toString(36).slice(2)}.png`);
    await exec("ffmpeg", ["-y", "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", out]);
    const img = await loadImage(out);
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, y0, img.width, y1 - y0).data;
  };
  const [da, db] = await Promise.all([grab(a), grab(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i += 4) {
    if (Math.abs(da[i]! - db[i]!) + Math.abs(da[i + 1]! - db[i + 1]!) + Math.abs(da[i + 2]! - db[i + 2]!) > 60) diff++;
  }
  return diff;
}

describe.skipIf(process.platform !== "darwin")("composeVideo", () => {
  let dir: string;
  let base: string;
  let out: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "eddi-compose-"));
    const [file] = makeFixtures(join(dir, "src"));
    const clip = await probeClip(file!);
    const plan: EditPlan = {
      version: 1,
      type: "product-demo",
      description: "",
      clips: [clip],
      timeline: [{ clipId: clip.id, start: 0, end: 6 }],
      captions: [{ start: 1, end: 3, text: "안녕하세요 오늘은 보조배터리", emphasis: ["보조배터리"] }],
      template: { id: "t", subtitleStyle: "bold-highlight", productName: "스마트 보조배터리", cta: "구매 링크는 프로필에" },
    };
    base = join(dir, "base.mp4");
    out = join(dir, "final.mp4");
    await runEdit(plan, base);
    await composeVideo(plan, base, out, { workDir: join(dir, "overlays") });
  }, 120_000);

  it("keeps the 9:16 size and the audio", async () => {
    const { stdout } = await exec("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "compact", out,
    ]);
    expect(stdout).toContain("width=1080|height=1920");
    expect(stdout).toContain("codec_type=audio");
  });

  it("draws the caption only while it is active", async () => {
    const during = await frameDiff(base, out, 2, 1260, 1680);
    const after = await frameDiff(base, out, 4, 1260, 1680);
    expect(during).toBeGreaterThan(3000);
    // 재인코딩 잡음(오버레이를 여러 장 겹칠수록 조금 늘어난다)만 남고 자막 글자는 없어야 한다.
    expect(after).toBeLessThan(500);
  });

  it("shows the product card at the start and the CTA at the end", async () => {
    expect(await frameDiff(base, out, 1, 160, 580)).toBeGreaterThan(1500);
    expect(await frameDiff(base, out, 5, 760, 1180)).toBeGreaterThan(1500);
    expect(await frameDiff(base, out, 4.5, 160, 580)).toBeLessThan(100);
  });
});

describe("자막 서체", () => {
  it("번들 서체 파일이 모두 있고 서체마다 다른 글자 모양으로 그려진다", async () => {
    const { FONTS } = await import("../src/fonts.js");
    const { existsSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    for (const spec of Object.values(FONTS)) {
      for (const f of spec.files) {
        expect(existsSync(fileURLToPath(new URL(`../assets/fonts/${f.file}`, import.meta.url)))).toBe(true);
      }
    }
    const caption = { text: "안녕하세요 오늘은 보조배터리" };
    const pngs = (["pretendard", "black-han-sans", "jua"] as const).map((f) =>
      renderCaptionPng(caption, "clean", f).toString("base64"),
    );
    expect(new Set(pngs).size).toBe(3);
  });

  it("한글 글리프가 있다(없으면 서로 다른 글자도 같은 두부 모양으로 그려진다)", () => {
    for (const font of ["pretendard", "black-han-sans", "jua"] as const) {
      const a = renderCaptionPng({ text: "가" }, "clean", font).toString("base64");
      const b = renderCaptionPng({ text: "힣" }, "clean", font).toString("base64");
      expect(a).not.toBe(b);
    }
  });
});

describe("강조 확대 효과", () => {
  const caption = { text: "안녕하세요 오늘은 보조배터리", emphasis: ["보조배터리"] };

  it("강조 단어는 배율이 커질수록 크게 그려지고, 강조가 없으면 배율이 영향이 없다", async () => {
    const { EMPHASIS_SCALE } = await import("../src/compose.js");
    const small = renderCaptionPng(caption, "bold-highlight", "pretendard", 1);
    const big = renderCaptionPng(caption, "bold-highlight", "pretendard", 1.4);
    expect(small.equals(big)).toBe(false);
    expect(renderCaptionPng(caption, "bold-highlight").equals(renderCaptionPng(caption, "bold-highlight", "pretendard", EMPHASIS_SCALE))).toBe(true);

    const plain = { text: "안녕하세요 오늘은" };
    expect(renderCaptionPng(plain, "clean", "pretendard", 1).equals(renderCaptionPng(plain, "clean", "pretendard", 1.4))).toBe(true);
  });

  it("강조가 있는 자막은 처음에 튀어나오는 프레임이 먼저 깔리고, 없으면 한 장이다", async () => {
    const { buildOverlays, POP_SCALES } = await import("../src/compose.js");
    const { EditPlan } = await import("../src/schema.js");
    const make = (captions: { start: number; end: number; text: string; emphasis?: string[] }[]) =>
      EditPlan.parse({
        version: 1,
        type: "talking-head",
        description: "",
        clips: [{ id: "clip1", path: "/x.mp4", duration: 10, width: 1080, height: 1920, hasAudio: true }],
        timeline: [{ clipId: "clip1", start: 0, end: 6 }],
        captions,
        template: { id: "t", subtitleStyle: "bold-highlight" },
      });
    const dir = mkdtempSync(join(tmpdir(), "eddi-pop-"));
    const withEmphasis = await buildOverlays(make([{ start: 1, end: 3, text: "오늘은 보조배터리", emphasis: ["보조배터리"] }]), { workDir: join(dir, "a") });
    expect(withEmphasis).toHaveLength(POP_SCALES.length + 1);
    // 프레임이 시간 순서로 이어지고 마지막 장이 자막 끝까지 간다.
    expect(withEmphasis[0]!.start).toBe(1);
    expect(withEmphasis.at(-1)!.end).toBe(3);
    withEmphasis.slice(1).forEach((o, i) => expect(o.start).toBeCloseTo(withEmphasis[i]!.end, 6));

    const plain = await buildOverlays(make([{ start: 1, end: 3, text: "오늘은 보조배터리" }]), { workDir: join(dir, "b") });
    expect(plain).toHaveLength(1);
  });
});

describe("후킹 문구", () => {
  it("첫 장면 동안만 자막과 겹치지 않는 자리에 띄운다", async () => {
    const { buildOverlays, HOOK_Y, CAPTION_Y } = await import("../src/compose.js");
    const { EditPlan } = await import("../src/schema.js");
    const plan = (type: "talking-head" | "reaction", position?: "top" | "bottom") =>
      EditPlan.parse({
        version: 1,
        type,
        description: "",
        clips: [{ id: "clip1", path: "/x.mp4", duration: 20, width: 1080, height: 1920, hasAudio: true }],
        timeline: [
          { clipId: "clip1", start: 10, end: 13.5 },
          { clipId: "clip1", start: 0, end: 8 },
        ],
        captions: [],
        template: { id: "t", subtitleStyle: "clean", hookText: "이거 모르면 손해", ...(position ? { captionPosition: position } : {}) },
      });
    const dir = mkdtempSync(join(tmpdir(), "eddi-hook-"));
    const talk = await buildOverlays(plan("talking-head"), { workDir: join(dir, "a") });
    expect(talk[0]).toMatchObject({ start: 0, end: 3, y: HOOK_Y.bottom });

    // 반응형은 맨 앞 훅 장면(3.5초) 동안 보인다.
    const reaction = await buildOverlays(plan("reaction"), { workDir: join(dir, "b") });
    expect(reaction[0]).toMatchObject({ start: 0, end: 3.5 });

    // 자막이 위쪽이면 후킹 문구는 아래쪽으로 간다.
    const top = await buildOverlays(plan("talking-head", "top"), { workDir: join(dir, "c") });
    expect(top[0]!.y).toBe(HOOK_Y.top);
    expect(Math.abs(HOOK_Y.top - CAPTION_Y.top)).toBeGreaterThan(400);
  });
});
