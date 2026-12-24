import { invertRanges } from "./analyze.js";
import type { ClipAnalysis, PlannerInput, Transcript } from "./providers.js";
import {
  type Caption,
  EditPlan,
  type SubtitleStyle,
  type TimelineSegment,
  segmentDuration,
  type VideoType,
} from "./schema.js";

const PAD = 0.15;
const MERGE_GAP = 0.4;
const MIN_SEGMENT = 0.5;
const MIN_SPEECH = 0.3;
const SILENT_CLIP_MAX = 5;
/** 반응형: 가장 길게 말한 구간의 앞 3초를 맨 앞에 훅으로 둔다. */
const HOOK_SEC = 3;
const HOOK_MIN_SOURCE = 1.5;
/** 제품 시연: 말 없는 장면은 2배속으로 최대 16초(원본 기준)까지 쓴다. */
const DEMO_SPEED = 2;
const DEMO_SILENT_SOURCE_MAX = 16;
const CAPTION_MAX_WORDS = 4;
const CAPTION_BREAK_GAP = 0.35;

const round = (n: number) => Math.round(n * 1000) / 1000;

const DEFAULT_TEMPLATE: Record<VideoType, { id: string; subtitleStyle: SubtitleStyle }> = {
  "talking-head": { id: "talking-head-basic", subtitleStyle: "bold-highlight" },
  reaction: { id: "reaction-basic", subtitleStyle: "bold-highlight" },
  "product-demo": { id: "product-demo-basic", subtitleStyle: "clean" },
};

export function defaultTemplate(type: VideoType) {
  return { ...DEFAULT_TEMPLATE[type] };
}

/** 말하는 구간만 남기되 앞뒤에 여유를 두고, 가까운 구간은 합친다. */
export function speechSegments(analysis: ClipAnalysis): TimelineSegment[] {
  const { clip, silence } = analysis;
  const padded = invertRanges(silence, clip.duration)
    .filter((r) => r.end - r.start >= MIN_SPEECH)
    .map((r) => ({
      start: Math.max(0, r.start - PAD),
      end: Math.min(clip.duration, r.end + PAD),
    }));

  const merged: { start: number; end: number }[] = [];
  for (const r of padded) {
    const last = merged[merged.length - 1];
    if (last && r.start - last.end < MERGE_GAP) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }

  return merged
    .filter((r) => r.end - r.start >= MIN_SEGMENT)
    .map((r) => ({ clipId: clip.id, start: round(r.start), end: round(r.end) }));
}

/** 편집 타임라인 기준으로 자막을 만든다. 구간 밖 단어는 버린다. */
export function buildCaptions(transcripts: Transcript[], timeline: TimelineSegment[]): Caption[] {
  const byClip = new Map(transcripts.map((t) => [t.clipId, t]));
  const words: { text: string; start: number; end: number }[] = [];

  let offset = 0;
  for (const seg of timeline) {
    const transcript = byClip.get(seg.clipId);
    const speed = seg.speed ?? 1;
    for (const w of transcript?.words ?? []) {
      if (w.start >= seg.start - 1e-6 && w.end <= seg.end + 1e-6) {
        words.push({
          text: w.text,
          start: round(offset + (w.start - seg.start) / speed),
          end: round(offset + (w.end - seg.start) / speed),
        });
      }
    }
    offset += segmentDuration(seg);
  }

  const captions: Caption[] = [];
  let group: typeof words = [];
  const flush = () => {
    const first = group[0];
    const last = group[group.length - 1];
    if (first && last) {
      captions.push({ start: first.start, end: last.end, text: group.map((w) => w.text).join(" ") });
    }
    group = [];
  };
  for (const w of words) {
    const prev = group[group.length - 1];
    if (prev && (group.length >= CAPTION_MAX_WORDS || w.start - prev.end > CAPTION_BREAK_GAP)) flush();
    group.push(w);
  }
  flush();

  // 같은 시각에 걸친 자막이 겹치지 않도록 앞 자막의 끝을 당긴다.
  for (let i = 1; i < captions.length; i++) {
    const prev = captions[i - 1]!;
    const cur = captions[i]!;
    if (prev.end > cur.start) prev.end = cur.start;
  }
  return captions.filter((c) => c.end > c.start);
}

/**
 * LLM 없이 만드는 기본 계획: 업로드 순서, 무음 제거, 사용자가 정한 길이 상한.
 * 반응형은 가장 길게 말한 구간의 앞부분을 훅으로 맨 앞에 두고, 제품 시연은 말 없는 장면을 배속한다.
 * LLM 계획이 검증에 실패했을 때의 되돌림 경로이기도 하다.
 */
export function fallbackPlan(input: PlannerInput): EditPlan {
  const { type, description, analyses, maxDuration, allowSpeedUp } = input;

  let timeline: TimelineSegment[] = [];
  for (const a of analyses) {
    const segs = speechSegments(a);
    if (segs.length > 0) {
      timeline.push(...segs);
    } else if (type === "product-demo" && allowSpeedUp) {
      // 말 없는 시연 장면은 배속으로 더 많은 분량을 짧게 보여 준다.
      timeline.push({
        clipId: a.clip.id,
        start: 0,
        end: round(Math.min(a.clip.duration, DEMO_SILENT_SOURCE_MAX)),
        speed: DEMO_SPEED,
      });
    } else if (type !== "talking-head") {
      // 말 없는 시연·B-roll 클립은 앞부분만 쓴다.
      timeline.push({ clipId: a.clip.id, start: 0, end: round(Math.min(a.clip.duration, SILENT_CLIP_MAX)) });
    }
  }
  if (type === "reaction") {
    const longest = timeline
      .filter((seg) => seg.speed === undefined)
      .reduce<TimelineSegment | undefined>(
        (best, seg) => (!best || seg.end - seg.start > best.end - best.start ? seg : best),
        undefined,
      );
    if (longest && longest.end - longest.start >= HOOK_MIN_SOURCE) {
      const end = round(Math.min(longest.end, longest.start + HOOK_SEC));
      timeline.unshift({ clipId: longest.clipId, start: longest.start, end });
    }
  }
  if (timeline.length === 0) {
    const first = analyses[0]!.clip;
    timeline = [{ clipId: first.id, start: 0, end: round(Math.min(first.duration, maxDuration)) }];
  }

  // 상한을 넘으면 뒤에서부터 자른다.
  const capped: TimelineSegment[] = [];
  let used = 0;
  for (const seg of timeline) {
    const room = maxDuration - used;
    if (room < MIN_SEGMENT) break;
    const len = segmentDuration(seg);
    capped.push(len <= room ? seg : { ...seg, end: round(seg.start + room * (seg.speed ?? 1)) });
    used += Math.min(len, room);
  }

  const transcripts = analyses.flatMap((a) => (a.transcript ? [a.transcript] : []));
  const plan = {
    version: 1 as const,
    type,
    description,
    clips: analyses.map((a) => a.clip),
    timeline: capped,
    maxDuration,
    captions: buildCaptions(transcripts, capped),
    template: DEFAULT_TEMPLATE[type],
  };
  return EditPlan.parse(plan);
}
