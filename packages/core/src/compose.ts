import { execFile } from "node:child_process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { type SKRSContext2D, createCanvas } from "@napi-rs/canvas";
import { OUTPUT_HEIGHT, OUTPUT_WIDTH } from "./edit.js";
import { fontCss } from "./fonts.js";
import type { Caption, CaptionFont, CaptionPosition, EditPlan, SubtitleStyle } from "./schema.js";
import { segmentDuration, timelineDuration } from "./schema.js";

const run = promisify(execFile);

const STRIP_HEIGHT = 420;
/**
 * 릴스 세이프존 (1080x1920). 위 220, 아래 420(=y 1500 까지), 좌우 35 는 비우고,
 * y 990~1500 구간은 오른쪽 170(=x 910 까지)도 비운다 (좋아요·댓글 버튼 자리).
 * 글자는 띠 가운데에 그려지므로 띠의 위쪽 y 는 "글자 중심 - 210" 이다.
 */
const RIGHT_DEAD_FROM_Y = 990;
const RIGHT_DEAD_WIDTH = 170;

/** upper: 오른쪽 버튼 구간(y 990~) 위라서 폭을 다 쓴다. lower: 그 구간에 걸치므로 가운데 기준으로 폭을 줄인다. */
type Zone = "upper" | "lower";

/** 자막 띠(420px)의 위쪽 y. 글자 중심은 위 420 · 가운데 800 · 아래 1250 이고, 제품명 카드(160)·CTA 카드(760)와 겹치지 않는다. */
export const CAPTION_Y: Record<CaptionPosition, number> = { top: 210, middle: 590, bottom: 1040 };
const CAPTION_ZONE: Record<CaptionPosition, Zone> = { top: "upper", middle: "upper", bottom: "lower" };

/** 글자(상자 배경이면 좌우 여백 40 포함, 아니면 외곽선 절반)가 세이프존 안에 들어오는 최대 글자 폭. */
const BOX_PAD_X = 40;
function maxTextWidth(zone: Zone, boxed: boolean): number {
  const pad = boxed ? BOX_PAD_X : 8;
  const half = zone === "lower" ? OUTPUT_WIDTH / 2 - RIGHT_DEAD_WIDTH - pad : OUTPUT_WIDTH / 2 - 35 - pad - 10;
  return Math.floor(half * 2);
}
const ACCENT = "#FFD400";

export const DEFAULT_CAPTION_FONT: CaptionFont = "pretendard";

export type ComposeOptions = {
  workDir: string;
};

export type Overlay = {
  png: string;
  start: number;
  end: number;
  y: number;
  height: number;
};

type StyleSpec = {
  weight: number;
  size: number;
  stroke: number;
  box: boolean;
  highlight: boolean;
};

const STYLES: Record<SubtitleStyle, StyleSpec> = {
  clean: { weight: 600, size: 68, stroke: 10, box: false, highlight: false },
  "bold-highlight": { weight: 800, size: 84, stroke: 14, box: false, highlight: true },
  box: { weight: 600, size: 64, stroke: 0, box: true, highlight: false },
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
    const padX = BOX_PAD_X;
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
  font: CaptionFont = DEFAULT_CAPTION_FONT,
  zone: Zone = "lower",
): Buffer {
  const spec = STYLES[style];
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = fontCss(font, spec.weight, spec.size);
  const lines = wrapWords(
    caption.text.split(/\s+/).filter(Boolean),
    (s) => ctx.measureText(s).width,
    maxTextWidth(zone, spec.box),
  );
  drawBlock(ctx, lines, spec, new Set(caption.emphasis ?? []), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

/** 후킹 문구: 큰 글씨 + 강조색, 첫 장면 위에 띄운다. */
export function renderHookPng(text: string, font: CaptionFont = DEFAULT_CAPTION_FONT, zone: Zone = "upper"): Buffer {
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = fontCss(font, 800, 92);
  const words = text.split(/\s+/).filter(Boolean);
  const lines = wrapWords(words, (s) => ctx.measureText(s).width, maxTextWidth(zone, false));
  drawBlock(ctx, lines, { weight: 800, size: 92, stroke: 16, box: false, highlight: true }, new Set(words), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

/** 후킹 문구 자리. 자막이 아래면 위쪽에, 자막이 위·가운데면 아래쪽에 둬 겹치지 않게 한다. */
export const HOOK_Y: Record<CaptionPosition, number> = { top: 1000, middle: 1000, bottom: 350 };
const HOOK_ZONE: Record<CaptionPosition, Zone> = { top: "lower", middle: "lower", bottom: "upper" };
const HOOK_DEFAULT_SEC = 3;

/** 제품명(처음 3초)·CTA(마지막 3초) 카드를 그린다. */
export function renderCardPng(text: string, font: CaptionFont = DEFAULT_CAPTION_FONT, zone: Zone = "upper"): Buffer {
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = fontCss(font, 800, 72);
  const lines = wrapWords(text.split(/\s+/).filter(Boolean), (s) => ctx.measureText(s).width, maxTextWidth(zone, true));
  drawBlock(ctx, lines, { weight: 800, size: 72, stroke: 0, box: true, highlight: false }, new Set(), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

export async function buildOverlays(plan: EditPlan, opts: ComposeOptions): Promise<Overlay[]> {
  await mkdir(opts.workDir, { recursive: true });
  const total = timelineDuration(plan.timeline);
  const overlays: Overlay[] = [];
  const font = plan.template.captionFont ?? DEFAULT_CAPTION_FONT;
  const position = plan.template.captionPosition ?? "bottom";

  for (const [i, cap] of plan.captions.entries()) {
    const png = join(opts.workDir, `caption-${String(i).padStart(3, "0")}.png`);
    await writeFile(png, renderCaptionPng(cap, plan.template.subtitleStyle, font, CAPTION_ZONE[position]));
    overlays.push({ png, start: cap.start, end: cap.end, y: CAPTION_Y[position], height: STRIP_HEIGHT });
  }

  // 후킹 문구는 처음 보여지는 장면 위에 띄운다. 반응형은 맨 앞 훅 장면 길이만큼, 나머지는 3초.
  const hook = plan.template.hookText?.trim();
  const first = plan.timeline[0];
  const hookEnd = Math.min(
    total,
    plan.type === "reaction" && first && plan.timeline.length >= 2 ? segmentDuration(first) : HOOK_DEFAULT_SEC,
  );
  if (hook && hookEnd > 0) {
    const png = join(opts.workDir, "hook.png");
    await writeFile(png, renderHookPng(hook, font, HOOK_ZONE[position]));
    overlays.push({ png, start: 0, end: hookEnd, y: HOOK_Y[position], height: STRIP_HEIGHT });
  }

  const cards: { text: string | undefined; start: number; end: number; y: number; name: string; zone: Zone }[] = [
    { text: plan.template.productName, start: 0, end: Math.min(3, total), y: 160, name: "product", zone: "upper" },
    { text: plan.template.cta, start: Math.max(0, total - 3), end: total, y: 760, name: "cta", zone: "lower" },
  ];
  for (const card of cards) {
    if (!card.text || card.end <= card.start) continue;
    const png = join(opts.workDir, `card-${card.name}.png`);
    await writeFile(png, renderCardPng(card.text, font, card.zone));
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
