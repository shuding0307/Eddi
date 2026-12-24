import { type SilenceRange, invertRanges } from "./analyze.js";
import type { Clip } from "./schema.js";
import type { Transcript } from "./providers.js";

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
