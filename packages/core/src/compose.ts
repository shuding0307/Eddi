import { execFile } from "node:child_process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { type SKRSContext2D, createCanvas } from "@napi-rs/canvas";
import { OUTPUT_HEIGHT, OUTPUT_WIDTH } from "./edit.js";
import type { Caption, CaptionPosition, EditPlan, SubtitleStyle } from "./schema.js";
import { timelineDuration } from "./schema.js";

const run = promisify(execFile);

const STRIP_HEIGHT = 420;
/** 자막 띠(420px)의 위쪽 y. 제품명 카드(160)·CTA 카드(760)와 겹치지 않게 잡았다. */
export const CAPTION_Y: Record<CaptionPosition, number> = { top: 300, middle: 600, bottom: 1260 };
const MAX_TEXT_WIDTH = 900;
const ACCENT = "#FFD400";

export const DEFAULT_FONT_FAMILY = "Apple SD Gothic Neo";

export type ComposeOptions = {
  workDir: string;
  /** 시스템에 설치된 한글 폰트 패밀리. 서버에서는 번들 폰트를 등록해 넘긴다. */
  fontFamily?: string;
};

export type Overlay = {
  png: string;
  start: number;
  end: number;
  y: number;
  height: number;
};

type StyleSpec = {
  font: (family: string) => string;
  stroke: number;
  box: boolean;
  highlight: boolean;
};

const STYLES: Record<SubtitleStyle, StyleSpec> = {
  clean: { font: (f) => `600 68px "${f}"`, stroke: 10, box: false, highlight: false },
  "bold-highlight": { font: (f) => `800 84px "${f}"`, stroke: 14, box: false, highlight: true },
  box: { font: (f) => `600 64px "${f}"`, stroke: 0, box: true, highlight: false },
};

/** 공백 단위로 줄바꿈하고, 한 단어가 너무 길면 글자 단위로 나눈다. */
export function wrapWords(
  words: string[],
  measure: (text: string) => number,
  maxWidth: number,
): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];

  const push = (w: string) => {
    if (line.length === 0 || measure([...line, w].join(" ")) <= maxWidth) {
      line.push(w);
    } else {
      lines.push(line);
      line = [w];
    }
  };

  for (const word of words) {
    if (measure(word) <= maxWidth) {
      push(word);
      continue;
    }
    let chunk = "";
    for (const ch of word) {
      if (chunk && measure(chunk + ch) > maxWidth) {
        push(chunk);
        chunk = "";
      }
      chunk += ch;
    }
    if (chunk) push(chunk);
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

function drawBlock(
  ctx: SKRSContext2D,
  lines: string[][],
  style: StyleSpec,
  emphasis: Set<string>,
  centerY: number,
) {
  const lineHeight = Math.round(parseInt(ctx.font.match(/(\d+)px/)?.[1] ?? "68", 10) * 1.3);
  const spaceW = ctx.measureText(" ").width;
  const top = centerY - (lines.length * lineHeight) / 2;

  if (style.box) {
    const widest = Math.max(...lines.map((l) => ctx.measureText(l.join(" ")).width));
    const padX = 40;
    const padY = 24;
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    ctx.beginPath();
    ctx.roundRect(
      (OUTPUT_WIDTH - widest) / 2 - padX,
      top - padY,
      widest + padX * 2,
      lines.length * lineHeight + padY * 2,
      28,
    );
    ctx.fill();
  }

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  lines.forEach((words, row) => {
    const lineW = ctx.measureText(words.join(" ")).width;
    let x = (OUTPUT_WIDTH - lineW) / 2;
    const y = top + row * lineHeight + lineHeight / 2;
    for (const word of words) {
      if (style.stroke > 0) {
        ctx.lineWidth = style.stroke;
        ctx.strokeStyle = "#000000";
        ctx.strokeText(word, x, y);
      }
      ctx.fillStyle = style.highlight && emphasis.has(word) ? ACCENT : "#FFFFFF";
      ctx.fillText(word, x, y);
      x += ctx.measureText(word).width + spaceW;
    }
  });
}

/** 자막 한 줄을 투명 배경 PNG 로 그린다. 하단 자막 영역(STRIP_HEIGHT)만 차지한다. */
export function renderCaptionPng(
  caption: Pick<Caption, "text" | "emphasis">,
  style: SubtitleStyle,
  fontFamily = DEFAULT_FONT_FAMILY,
): Buffer {
  const spec = STYLES[style];
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = spec.font(fontFamily);
  const lines = wrapWords(
    caption.text.split(/\s+/).filter(Boolean),
    (s) => ctx.measureText(s).width,
    MAX_TEXT_WIDTH,
  );
  drawBlock(ctx, lines, spec, new Set(caption.emphasis ?? []), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

/** 제품명(처음 3초)·CTA(마지막 3초) 카드를 그린다. */
export function renderCardPng(text: string, fontFamily = DEFAULT_FONT_FAMILY): Buffer {
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = `800 72px "${fontFamily}"`;
  const lines = wrapWords(text.split(/\s+/).filter(Boolean), (s) => ctx.measureText(s).width, MAX_TEXT_WIDTH);
  drawBlock(ctx, lines, { font: () => "", stroke: 0, box: true, highlight: false }, new Set(), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

export async function buildOverlays(plan: EditPlan, opts: ComposeOptions): Promise<Overlay[]> {
  await mkdir(opts.workDir, { recursive: true });
  const total = timelineDuration(plan.timeline);
  const overlays: Overlay[] = [];
  const font = opts.fontFamily ?? DEFAULT_FONT_FAMILY;

  for (const [i, cap] of plan.captions.entries()) {
    const png = join(opts.workDir, `caption-${String(i).padStart(3, "0")}.png`);
    await writeFile(png, renderCaptionPng(cap, plan.template.subtitleStyle, font));
    overlays.push({ png, start: cap.start, end: cap.end, y: CAPTION_Y[plan.template.captionPosition ?? "bottom"], height: STRIP_HEIGHT });
  }

  const cards: { text: string | undefined; start: number; end: number; y: number; name: string }[] = [
    { text: plan.template.productName, start: 0, end: Math.min(3, total), y: 160, name: "product" },
    { text: plan.template.cta, start: Math.max(0, total - 3), end: total, y: 760, name: "cta" },
  ];
  for (const card of cards) {
    if (!card.text || card.end <= card.start) continue;
    const png = join(opts.workDir, `card-${card.name}.png`);
    await writeFile(png, renderCardPng(card.text, font));
    overlays.push({ png, start: card.start, end: card.end, y: card.y, height: STRIP_HEIGHT });
  }
  return overlays;
}

export function buildOverlayArgs(basePath: string, overlays: Overlay[], outPath: string): string[] {
  const inputs = ["-i", basePath];
  const filters: string[] = [];
  let prev = "0:v";
  overlays.forEach((o, i) => {
    inputs.push("-i", o.png);
    const out = `v${i + 1}`;
    filters.push(
      `[${prev}][${i + 1}:v]overlay=0:${o.y}:enable='between(t,${o.start.toFixed(3)},${o.end.toFixed(3)})'[${out}]`,
    );
    prev = out;
  });
  return [
    "-y", "-hide_banner", "-v", "error",
    ...inputs,
    "-filter_complex", filters.join(";"),
    "-map", `[${prev}]`, "-map", "0:a",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "copy",
    "-movflags", "+faststart",
    outPath,
  ];
}

/** 편집 결과(base) 위에 자막과 제품명·CTA 카드를 입혀 최종 mp4 를 만든다. */
export async function composeVideo(
  plan: EditPlan,
  basePath: string,
  outPath: string,
  opts: ComposeOptions,
): Promise<void> {
  const overlays = await buildOverlays(plan, opts);
  if (overlays.length === 0) {
    await copyFile(basePath, outPath);
    return;
  }
  await run("ffmpeg", buildOverlayArgs(basePath, overlays, outPath), { maxBuffer: 16 * 1024 * 1024 });
}

export const FRAME_SIZE = { width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT };
