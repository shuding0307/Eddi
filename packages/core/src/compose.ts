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
/** 자막 띠(420px)의 위쪽 y. 제품명 카드(160)·CTA 카드(760)와 겹치지 않게 잡았다. */
export const CAPTION_Y: Record<CaptionPosition, number> = { top: 300, middle: 600, bottom: 1260 };
const MAX_TEXT_WIDTH = 900;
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
  /** 강조 단어를 키우는 배율. 1 이면 키우지 않는다. */
  emphasisScale: number;
};

/** 강조 단어가 자리 잡았을 때의 확대 배율, 그리고 나타날 때 튀어나오는 크기 변화(배율 1 기준). */
export const EMPHASIS_SCALE = 1.25;
export const POP_SCALES = [1.0, 1.4, 1.25];
const POP_FRAME_SEC = 0.06;

const STYLES: Record<SubtitleStyle, StyleSpec> = {
  clean: { weight: 600, size: 68, stroke: 10, box: false, highlight: false, emphasisScale: EMPHASIS_SCALE },
  "bold-highlight": { weight: 800, size: 84, stroke: 14, box: false, highlight: true, emphasisScale: EMPHASIS_SCALE },
  box: { weight: 600, size: 64, stroke: 0, box: true, highlight: false, emphasisScale: EMPHASIS_SCALE },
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
  font: CaptionFont,
  emphasis: Set<string>,
  centerY: number,
  /** 강조 단어를 지금 이 배율로 그린다(튀어나오는 효과용). 자리는 `style.emphasisScale` 기준으로 잡는다. */
  drawScale = style.emphasisScale,
) {
  const base = fontCss(font, style.weight, style.size);
  const scaledFont = (scale: number) => fontCss(font, style.weight, Math.round(style.size * scale));
  // 키운 단어가 윗줄·아랫줄에 닿지 않도록 강조가 있는 블록은 줄 간격을 조금 넓힌다.
  const hasEmphasis = lines.some((l) => l.some((w) => emphasis.has(w)));
  const lineHeight = Math.round(style.size * 1.3 * (hasEmphasis && style.emphasisScale > 1 ? 1.1 : 1));
  const scaleOf = (word: string) => (emphasis.has(word) ? style.emphasisScale : 1);

  /** 단어가 차지하는 자리 폭: 항상 자리 잡은 배율 기준이라 튀어나오는 동안에도 줄바꿈이 흔들리지 않는다. */
  const slotWidth = (word: string) => {
    ctx.font = scaledFont(scaleOf(word));
    return ctx.measureText(word).width;
  };
  ctx.font = base;
  const spaceW = ctx.measureText(" ").width;
  const lineWidth = (words: string[]) => words.reduce((sum, w) => sum + slotWidth(w), 0) + spaceW * (words.length - 1);
  const top = centerY - (lines.length * lineHeight) / 2;

  if (style.box) {
    const widest = Math.max(...lines.map(lineWidth));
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
    let x = (OUTPUT_WIDTH - lineWidth(words)) / 2;
    const y = top + row * lineHeight + lineHeight / 2;
    for (const word of words) {
      const slot = slotWidth(word);
      const emphasized = emphasis.has(word);
      // 강조 단어는 자리 한가운데를 기준으로 커졌다 자리 잡는다.
      const scale = emphasized ? drawScale : 1;
      ctx.font = scaledFont(scale);
      const w = ctx.measureText(word).width;
      const wx = x + (slot - w) / 2;
      if (style.stroke > 0) {
        ctx.lineWidth = style.stroke;
        ctx.strokeStyle = "#000000";
        ctx.strokeText(word, wx, y);
      }
      ctx.fillStyle = style.highlight && emphasized ? ACCENT : "#FFFFFF";
      ctx.fillText(word, wx, y);
      x += slot + spaceW;
    }
  });
}

/** 자막 한 줄을 투명 배경 PNG 로 그린다. 하단 자막 영역(STRIP_HEIGHT)만 차지한다. */
export function renderCaptionPng(
  caption: Pick<Caption, "text" | "emphasis">,
  style: SubtitleStyle,
  font: CaptionFont = DEFAULT_CAPTION_FONT,
  /** 강조 단어를 지금 이 배율로 그린다. 생략하면 자리 잡은 배율. */
  emphasisScale?: number,
): Buffer {
  const spec = STYLES[style];
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  const emphasis = new Set(caption.emphasis ?? []);
  const slot = (word: string) => {
    ctx.font = fontCss(font, spec.weight, Math.round(spec.size * (emphasis.has(word) ? spec.emphasisScale : 1)));
    return ctx.measureText(word).width;
  };
  ctx.font = fontCss(font, spec.weight, spec.size);
  const spaceW = ctx.measureText(" ").width;
  const lines = wrapWords(
    caption.text.split(/\s+/).filter(Boolean),
    (s) => {
      const words = s.split(" ");
      return words.reduce((sum, w) => sum + slot(w), 0) + spaceW * (words.length - 1);
    },
    MAX_TEXT_WIDTH,
  );
  drawBlock(ctx, lines, spec, font, emphasis, STRIP_HEIGHT / 2, emphasisScale);
  return canvas.toBuffer("image/png");
}

/** 후킹 문구: 큰 글씨 + 강조색, 첫 장면 위에 띄운다. */
export function renderHookPng(text: string, font: CaptionFont = DEFAULT_CAPTION_FONT): Buffer {
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = fontCss(font, 800, 92);
  const words = text.split(/\s+/).filter(Boolean);
  const lines = wrapWords(words, (s) => ctx.measureText(s).width, MAX_TEXT_WIDTH);
  drawBlock(ctx, lines, { weight: 800, size: 92, stroke: 16, box: false, highlight: true, emphasisScale: 1 }, font, new Set(words), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

/** 후킹 문구 자리. 자막이 아래면 위쪽에, 자막이 위·가운데면 아래쪽에 둬 겹치지 않게 한다. */
export const HOOK_Y: Record<CaptionPosition, number> = { top: 1000, middle: 1000, bottom: 350 };
const HOOK_DEFAULT_SEC = 3;

/** 제품명(처음 3초)·CTA(마지막 3초) 카드를 그린다. */
export function renderCardPng(text: string, font: CaptionFont = DEFAULT_CAPTION_FONT): Buffer {
  const canvas = createCanvas(OUTPUT_WIDTH, STRIP_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.font = fontCss(font, 800, 72);
  const lines = wrapWords(text.split(/\s+/).filter(Boolean), (s) => ctx.measureText(s).width, MAX_TEXT_WIDTH);
  drawBlock(ctx, lines, { weight: 800, size: 72, stroke: 0, box: true, highlight: false, emphasisScale: 1 }, font, new Set(), STRIP_HEIGHT / 2);
  return canvas.toBuffer("image/png");
}

export async function buildOverlays(plan: EditPlan, opts: ComposeOptions): Promise<Overlay[]> {
  await mkdir(opts.workDir, { recursive: true });
  const total = timelineDuration(plan.timeline);
  const overlays: Overlay[] = [];
  const font = plan.template.captionFont ?? DEFAULT_CAPTION_FONT;

  const captionY = CAPTION_Y[plan.template.captionPosition ?? "bottom"];
  for (const [i, cap] of plan.captions.entries()) {
    const name = String(i).padStart(3, "0");
    const hasEmphasis = (cap.emphasis ?? []).some((w) => cap.text.split(/\s+/).includes(w));
    // 강조 단어가 있으면 처음 0.2초 동안 튀어나왔다 자리 잡는다(프레임 몇 장을 시간 구간별로 겹친다).
    const popSec = POP_FRAME_SEC * POP_SCALES.length;
    const pop = hasEmphasis && cap.end - cap.start > popSec + 0.1;
    let from = cap.start;
    if (pop) {
      for (const [k, scale] of POP_SCALES.entries()) {
        const png = join(opts.workDir, `caption-${name}-pop${k}.png`);
        await writeFile(png, renderCaptionPng(cap, plan.template.subtitleStyle, font, scale));
        overlays.push({ png, start: from, end: from + POP_FRAME_SEC, y: captionY, height: STRIP_HEIGHT });
        from += POP_FRAME_SEC;
      }
    }
    const png = join(opts.workDir, `caption-${name}.png`);
    await writeFile(png, renderCaptionPng(cap, plan.template.subtitleStyle, font));
    overlays.push({ png, start: from, end: cap.end, y: captionY, height: STRIP_HEIGHT });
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
    await writeFile(png, renderHookPng(hook, font));
    overlays.push({ png, start: 0, end: hookEnd, y: HOOK_Y[plan.template.captionPosition ?? "bottom"], height: STRIP_HEIGHT });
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
