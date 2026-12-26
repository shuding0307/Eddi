import { type SilenceRange, invertRanges } from "./analyze.js";
import type { Clip } from "./schema.js";
import type { Transcript } from "./providers.js";

const round3 = (n: number) => Math.round(n * 1000) / 1000;

const MIN_SPEECH_OVERLAP = 0.1;

/**
 * 무음 구간 안에서만 나온 단어를 지운다. whisper 는 무음에서 "감사합니다" 같은 문장을 지어내기 때문이다.
 * 단어 시각은 앞 무음을 포함해 늘어나므로, 말하는 구간과 조금이라도 겹치는 단어는 남긴다.
 */
export function dropSilentWords(t: Transcript, clip: Clip, silence: SilenceRange[]): Transcript {
  const speech = invertRanges(silence, clip.duration);
  const words = t.words.filter((w) => {
    const overlap = speech.reduce((sum, r) => sum + Math.max(0, Math.min(w.end, r.end) - Math.max(w.start, r.start)), 0);
    return overlap >= Math.min(MIN_SPEECH_OVERLAP, w.end - w.start);
  });
  if (words.length === t.words.length) return t;
  return { ...t, words, text: words.map((w) => w.text).join(" ") };
}

/** 단어 목록을 0.6초 넘게 쉬는 지점마다 끊어 문장 단위 줄로 묶는다. */
export function transcriptLines(t: Transcript, gap = 0.6): { start: number; end: number; text: string }[] {
  const lines: { start: number; end: number; text: string }[] = [];
  let cur: { start: number; end: number; words: string[] } | undefined;
  for (const w of t.words) {
    if (cur && w.start - cur.end <= gap) {
      cur.end = w.end;
      cur.words.push(w.text);
    } else {
      if (cur) lines.push({ start: round3(cur.start), end: round3(cur.end), text: cur.words.join(" ") });
      cur = { start: w.start, end: w.end, words: [w.text] };
    }
  }
  if (cur) lines.push({ start: round3(cur.start), end: round3(cur.end), text: cur.words.join(" ") });
  return lines;
}

