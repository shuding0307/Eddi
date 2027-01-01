import type { Transcript } from "./providers.js";
import { rebuildCaptions, similarity } from "./retakes.js";
import { transcriptLines } from "./transcript.js";
import { type Caption, type EditPlan, type TimelineSegment, segmentDuration } from "./schema.js";

/** 대본 한 줄이 영상 어디서 말해졌는지 후보 하나. 원본 클립 기준 초 단위. */
export type ScriptCandidate = {
  clipId: string;
  start: number;
  end: number;
  /** 그 구간에서 실제로 인식된 말 */
  text: string;
  /** 대본과 비슷한 정도(0~1) */
  score: number;
};

export type ScriptMatch = {
  /** 0부터 센 대본 줄 번호 */
  index: number;
  text: string;
  /** 점수가 높은 순(같으면 뒤에 나온 테이크 먼저). 최대 3개 */
  candidates: ScriptCandidate[];
  /** 영상에서 찾았는지(가장 좋은 후보의 점수가 `MIN_MATCH` 이상) */
  matched: boolean;
};

/** 이 점수 이상이면 대본 줄을 영상에서 찾은 것으로 본다. */
export const MIN_MATCH = 0.35;
/** 확실히 말한 줄의 점수. */
export const STRONG_MATCH = 0.5;

const LINE_GAP = 0.5;
const MAX_WINDOW = 3;
const PAD_BEFORE = 0.1;
const PAD_AFTER = 0.2;
const TOP = 3;
const CAPTION_MAX_WORDS = 4;
const MIN_OVERLAP = 0.3;
const round = (n: number) => Math.round(n * 1000) / 1000;

/** 줄바꿈과 문장 끝(. ? ! …)으로 대본을 문장 목록으로 나눈다. 빈 줄은 버린다. */
export function splitScript(text: string): string[] {
  return text
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.?!…。！？])\s+/u))
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 대본의 각 줄이 영상(대본이 인식된 말) 어디서 말해졌는지 찾는다. 말이 끊겨 문장이 여러 줄로 인식될 수 있어
 * 이어진 1~3줄을 묶어 비교하고, 같은 줄을 여러 번 말했으면(NG) 후보를 여러 개 돌려준다.
 */
export function alignScript(
  lines: string[],
  transcripts: Transcript[],
  durations: Map<string, number>,
): ScriptMatch[] {
  const heard = transcripts.flatMap((t) => {
    const ls = transcriptLines(t, LINE_GAP);
    const out: { clipId: string; start: number; end: number; text: string }[] = [];
    for (let i = 0; i < ls.length; i++) {
      for (let n = 1; n <= MAX_WINDOW && i + n <= ls.length; n++) {
        const win = ls.slice(i, i + n);
        out.push({
          clipId: t.clipId,
          start: round(Math.max(0, win[0]!.start - PAD_BEFORE)),
          end: round(Math.min(durations.get(t.clipId) ?? Infinity, win[n - 1]!.end + PAD_AFTER)),
          text: win.map((l) => l.text).join(" "),
        });
      }
    }
    return out;
  });

  return lines.map((text, index) => {
    const scored = heard
      .map((h) => ({ ...h, score: round(similarity(text, h.text)) }))
      .filter((c) => c.score > 0)
      // 점수가 높은 순, 같으면 뒤에 나온 것(보통 더 잘 말한 마지막 테이크)
      .sort((a, b) => b.score - a.score || b.start - a.start);

    const candidates: ScriptCandidate[] = [];
    for (const c of scored) {
      const overlaps = candidates.some(
        (p) => p.clipId === c.clipId && Math.min(p.end, c.end) - Math.max(p.start, c.start) > 0.5 * (c.end - c.start),
      );
      if (!overlaps) candidates.push(c);
      if (candidates.length >= TOP) break;
    }
    return { index, text, candidates, matched: (candidates[0]?.score ?? 0) >= MIN_MATCH };
  });
}

/** 찾은 줄의 가장 좋은 후보를 대본 순서대로 이어 타임라인을 만든다. 같은 클립에서 바로 이어지는 구간은 합친다. */
export function scriptTimeline(matches: ScriptMatch[]): TimelineSegment[] {
  const timeline: TimelineSegment[] = [];
  for (const m of matches) {
    const best = m.matched ? m.candidates[0] : undefined;
    if (!best) continue;
    const last = timeline[timeline.length - 1];
    if (last && last.clipId === best.clipId && best.start >= last.start && best.start - last.end < 0.4) {
      last.end = Math.max(last.end, best.end);
    } else {
      timeline.push({ clipId: best.clipId, start: best.start, end: best.end });
    }
  }
  return timeline;
}

const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** 타임라인 구간이 대본의 어느 줄을 말하는 구간인지. 후보와 가장 많이 겹치는 줄, 없으면 undefined. */
function lineOf(seg: TimelineSegment, matches: ScriptMatch[]): number | undefined {
  let best: { index: number; sec: number } | undefined;
  for (const m of matches) {
    for (const c of m.candidates) {
      if (c.clipId !== seg.clipId || c.score < MIN_MATCH) continue;
      const sec = overlap(seg, c);
      // 겹친 시간에 점수를 곱해, 여러 줄이 이어 붙은 느슨한 후보보다 그 줄만 정확히 말한 후보를 앞세운다.
      const weight = sec * c.score;
      if (sec > MIN_OVERLAP && (!best || weight > best.sec)) best = { index: m.index, sec: weight };
    }
  }
  return best?.index;
}

/**
 * 대본 문장으로 자막을 만든다(음성 인식 오타 대신 대본의 글자). 구간이 말하는 줄을 찾아 그 줄의 단어를 구간의
 * 실제로 말한 시간대에 4단어씩 나눠 놓는다. 한 줄이 여러 구간에 걸치면 구간의 말한 시간 비율로 단어를 나눈다.
 */
export function buildScriptCaptions(
  timeline: TimelineSegment[],
  matches: ScriptMatch[],
  transcripts: Transcript[],
): Caption[] {
  const byClip = new Map(transcripts.map((t) => [t.clipId, t]));
  type Slot = { start: number; end: number };
  const slots = new Map<number, Slot[]>();

  let offset = 0;
  for (const seg of timeline) {
    const speed = seg.speed ?? 1;
    const line = lineOf(seg, matches);
    if (line !== undefined) {
      const spoken = (byClip.get(seg.clipId)?.words ?? []).filter(
        (w) => w.start >= seg.start - 1e-6 && w.end <= seg.end + 1e-6,
      );
      const from = spoken[0] ? offset + (spoken[0].start - seg.start) / speed : offset;
      const to = spoken.length ? offset + (spoken[spoken.length - 1]!.end - seg.start) / speed : offset + segmentDuration(seg);
      if (to > from) slots.set(line, [...(slots.get(line) ?? []), { start: round(from), end: round(to) }]);
    }
    offset += segmentDuration(seg);
  }

  const captions: Caption[] = [];
  for (const [line, spans] of slots) {
    const words = matches[line]!.text.split(/\s+/).filter(Boolean);
    const total = spans.reduce((n, s) => n + (s.end - s.start), 0);
    let given = 0;
    spans.forEach((span, i) => {
      const last = i === spans.length - 1;
      const share = last ? words.length - given : Math.max(0, Math.round((words.length * (span.end - span.start)) / total));
      const mine = words.slice(given, given + share);
      given += mine.length;
      if (mine.length === 0) return;
      const chars = mine.join("").length || 1;
      let t = span.start;
      for (let k = 0; k < mine.length; k += CAPTION_MAX_WORDS) {
        const group = mine.slice(k, k + CAPTION_MAX_WORDS);
        const len = ((span.end - span.start) * group.join("").length) / chars;
        captions.push({ start: round(t), end: round(t + len), text: group.join(" ") });
        t += len;
      }
    });
  }
  captions.sort((a, b) => a.start - b.start);
  // 겹치지 않게 앞 자막의 끝을 당긴다.
  for (let i = 1; i < captions.length; i++) {
    if (captions[i - 1]!.end > captions[i]!.start) captions[i - 1]!.end = captions[i]!.start;
  }
  return captions.filter((c) => c.end > c.start);
}

/**
 * 컷 구간이 바뀌었을 때 자막을 다시 만든다. 대본이 있으면 음성 인식 결과 대신 대본 문장으로 만들어
 * 컷을 고치거나 쉼을 걷어 내도 자막이 대본 그대로 남게 한다.
 */
export function captionsForTimeline(
  plan: EditPlan,
  timeline: TimelineSegment[],
  transcripts: Transcript[],
  matches?: ScriptMatch[],
): Caption[] {
  return matches?.some((m) => m.matched)
    ? buildScriptCaptions(timeline, matches, transcripts)
    : rebuildCaptions(plan, timeline, transcripts);
}

/** 대본 내용이 길이 상한 안에 다 들어가도록 배속으로만 맞춘다(줄을 덜어 내지 않는다). 안 되면 이유를 알리는 오류. */
export const SCRIPT_MAX_SPEEDUP = 1.5;
export function fitScriptToDuration(timeline: TimelineSegment[], maxDuration: number, allowSpeedUp: boolean): TimelineSegment[] {
  const total = timeline.reduce((n, s) => n + segmentDuration(s), 0);
  if (total <= maxDuration + 1e-6) return timeline;
  const need = total / maxDuration;
  if (!allowSpeedUp || need > SCRIPT_MAX_SPEEDUP) {
    const hint = allowSpeedUp
      ? `최대 ${SCRIPT_MAX_SPEEDUP}배속으로도 못 담아요`
      : `배속을 켜면 최대 ${SCRIPT_MAX_SPEEDUP}배속까지 담을 수 있어요`;
    throw new Error(
      `대본 내용이 ${total.toFixed(0)}초라서 영상 길이 상한 ${maxDuration}초를 넘어요. ${hint}. 길이를 늘리거나 대본을 줄여 주세요`,
    );
  }
  return timeline.map((s) => ({ ...s, speed: Math.ceil((s.speed ?? 1) * need * 100) / 100 }));
}

/**
 * 대본대로 편집됐는지 확인한다: 확실히 말한 줄이 편집에서 빠지지 않았는지, 줄 순서가 대본과 같은지.
 * 모델이 대본을 무시하면 이 피드백으로 다시 만들게 한다.
 */
export function scriptIssues(plan: EditPlan, matches: ScriptMatch[]): string[] {
  const issues: string[] = [];
  const covered: { index: number; at: number }[] = [];
  for (const m of matches) {
    const strong = m.candidates.filter((c) => c.score >= MIN_MATCH && c.score >= (m.candidates[0]?.score ?? 0) - 0.15);
    if (strong.length === 0) continue;
    // 후보 중 하나(다른 테이크 포함)라도 절반 이상 쓰였으면 말한 줄이 들어간 것으로 본다.
    let at = -1;
    for (const c of strong) {
      const i = plan.timeline.findIndex((s) => s.clipId === c.clipId && overlap(s, c) >= 0.5 * (c.end - c.start));
      if (i >= 0) {
        at = i;
        break;
      }
    }
    if (at < 0) {
      const b = strong[0]!;
      issues.push(`대본 ${m.index + 1}번째 줄 "${m.text}" 을 말한 구간(${b.clipId} ${b.start}~${b.end}초)이 편집에 빠졌다`);
    } else {
      covered.push({ index: m.index, at });
    }
  }
  for (let i = 1; i < covered.length; i++) {
    if (covered[i]!.at < covered[i - 1]!.at) {
      issues.push(`대본 순서와 다르다: ${covered[i]!.index + 1}번째 줄이 ${covered[i - 1]!.index + 1}번째 줄보다 앞에 나온다`);
      break;
    }
  }
  return issues.slice(0, 5);
}
