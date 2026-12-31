import { speechRanges } from "./fallback.js";
import type { ClipAnalysis, Transcript } from "./providers.js";
import { EditPlan, type TimelineSegment } from "./schema.js";
import { type ScriptMatch, captionsForTimeline } from "./script.js";

/** 조각 하나가 이보다 짧으면 버린다. */
const MIN_PIECE = 0.25;
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * AI 가 고른 컷 구간 안에 남은 무음을 걷어 낸다. 구간을 말하는 구간(앞뒤 여유 포함)과 겹치는 부분만 남기고,
 * 중간에 쉬는 곳이 있으면 구간을 둘로 나눈다. 배속은 그대로 이어받는다.
 * 말이 없는 클립(소리 없음 등)의 구간은 건드리지 않고, 결과가 비면 원래 계획을 돌려준다.
 */
export function tightenTimeline(timeline: TimelineSegment[], analyses: ClipAnalysis[]): TimelineSegment[] {
  const speech = new Map(analyses.filter((a) => a.clip.hasAudio).map((a) => [a.clip.id, speechRanges(a)]));
  const out: TimelineSegment[] = [];
  for (const seg of timeline) {
    const ranges = speech.get(seg.clipId);
    if (!ranges || ranges.length === 0) {
      out.push(seg);
      continue;
    }
    for (const r of ranges) {
      const start = Math.max(seg.start, r.start);
      const end = Math.min(seg.end, r.end);
      if (end - start >= MIN_PIECE) out.push({ ...seg, start: round(start), end: round(end) });
    }
  }
  return out.length > 0 ? out : timeline;
}

/** 계획의 컷 구간을 촘촘하게 다듬고, 구간이 바뀌었으면 자막을 새 컷에 맞춰 다시 만든다. */
export function tightenPlan(
  plan: EditPlan,
  analyses: ClipAnalysis[],
  transcripts: Transcript[],
  script?: ScriptMatch[],
): EditPlan {
  const timeline = tightenTimeline(plan.timeline, analyses);
  const same =
    timeline.length === plan.timeline.length &&
    timeline.every((s, i) => s.start === plan.timeline[i]!.start && s.end === plan.timeline[i]!.end);
  if (same) return plan;
  return EditPlan.parse({ ...plan, timeline, captions: captionsForTimeline(plan, timeline, transcripts, script) });
}
