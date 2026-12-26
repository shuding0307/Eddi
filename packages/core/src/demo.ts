import { invertRanges } from "./analyze.js";
import type { ClipAnalysis } from "./providers.js";

/** 이 길이(초) 이상이면서 말이 거의 없는 클립을 시연 화면으로 본다. */
export const DEMO_MIN_DURATION = 20;
const DEMO_MAX_SPEECH_RATIO = 0.15;

/** 클립 길이에서 말하는 구간이 차지하는 비율(0~1). 소리가 없으면 0. */
export function speechRatio(a: ClipAnalysis): number {
  if (!a.clip.hasAudio) return 0;
  const speech = invertRanges(a.silence, a.clip.duration).reduce((n, r) => n + r.end - r.start, 0);
  return speech / a.clip.duration;
}

/**
 * 말 없이 오래 이어지는 시연·사용 화면인지. 유형과 무관하게 판단한다(반응형의 "사용 클립"도 해당).
 * 음성 인식이 무음에서 지어낸 단어가 아니라 실제 소리 구간을 기준으로 하므로, whisper 가 엉뚱한 말을 내도 시연으로 본다.
 */
export function isDemoClip(a: ClipAnalysis): boolean {
  return a.clip.duration >= DEMO_MIN_DURATION && speechRatio(a) < DEMO_MAX_SPEECH_RATIO;
}
