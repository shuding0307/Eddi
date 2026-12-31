import { invertRanges } from "./analyze.js";
import { isDemoClip } from "./demo.js";
import { buildScriptCaptions, scriptTimeline } from "./script.js";
import type { ClipAnalysis, PlannerInput, Transcript } from "./providers.js";
import {
  type Caption,
  EditPlan,
  type SubtitleStyle,
  type TimelineSegment,
  segmentDuration,
  type VideoType,
} from "./schema.js";

/** 말 앞뒤에 남기는 여유. 너무 줄이면 첫 글자가 잘린다. */
const PAD = 0.06;
/** 여유를 붙인 뒤에도 이 값 이상 떨어진 말 사이는 자른다(무음 약 0.22초부터). */
const MERGE_GAP = 0.1;
const MIN_SEGMENT = 0.25;
const MIN_SPEECH = 0.15;
const SILENT_CLIP_MAX = 5;
/** 반응형: 가장 길게 말한 구간의 앞 3초를 맨 앞에 훅으로 둔다. */
const HOOK_SEC = 3;
const HOOK_MIN_SOURCE = 1.5;
/** 제품 시연: 말 없는 장면은 2배속으로 보여 준다. */
const DEMO_SPEED = 2;
/** 제품 시연: 한 장면 조각은 출력 기준 약 3초. 클립 전체에서 이 조각을 골고루 뽑는다. */
const DEMO_CHUNK_OUT = 3;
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
  const { clip } = analysis;
  return speechRanges(analysis)
    .filter((r) => r.end - r.start >= MIN_SEGMENT)
    .map((r) => ({ clipId: clip.id, start: round(r.start), end: round(r.end) }));
}

/** 말하는 구간(앞뒤 여유 포함). 가까운 구간은 합치고, 너무 짧은 소리 조각은 버린다. */
export function speechRanges(analysis: ClipAnalysis): { start: number; end: number }[] {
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

  return merged;
}

/**
 * 클립 전체에서 골고루 장면을 뽑는다. 출력 `outBudget` 초 분량을 3초 안팎 조각으로 나눠
 * 클립 처음부터 끝까지 같은 간격으로 놓는다(앞부분만 쓰고 끝나지 않게).
 */
export function spreadSegments(
  clipId: string,
  duration: number,
  outBudget: number,
  speed = 1,
): TimelineSegment[] {
  const withSpeed = (start: number, end: number): TimelineSegment => ({
    clipId,
    start: round(start),
    end: round(end),
    ...(speed > 1 ? { speed } : {}),
  });
  const sourceBudget = outBudget * speed;
  if (duration <= sourceBudget) return [withSpeed(0, duration)];

  const chunk = DEMO_CHUNK_OUT * speed;
  const count = Math.max(2, Math.round(sourceBudget / chunk));
  const len = sourceBudget / count;
  const segments: TimelineSegment[] = [];
  for (let i = 0; i < count; i++) {
    const start = ((duration - len) * i) / (count - 1);
    segments.push(withSpeed(start, start + len));
  }
  return segments;
}

/**
 * 총 길이가 상한을 넘을 때 뒤를 자르지 않고 구간을 고르게 덜어 낸다. 처음과 끝은 남긴다.
 * (도입과 결과 장면이 모두 보이게 하려는 제품 시연용)
 */
export function dropEvenly(timeline: TimelineSegment[], maxDuration: number): TimelineSegment[] {
  const total = (segs: TimelineSegment[]) => segs.reduce((n, s) => n + segmentDuration(s), 0);
  if (total(timeline) <= maxDuration) return timeline;
  for (let keep = timeline.length - 1; keep >= 2; keep--) {
    const picked = Array.from(
      { length: keep },
      (_, i) => timeline[Math.round((i * (timeline.length - 1)) / (keep - 1))]!,
    );
    if (total(picked) <= maxDuration) return picked;
  }
  return timeline;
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

/** 길이 상한을 넘는 뒤쪽 구간을 자른다(마지막 구간은 상한에 맞춰 줄인다). */
function capToDuration(timeline: TimelineSegment[], maxDuration: number): TimelineSegment[] {
  const capped: TimelineSegment[] = [];
  let used = 0;
  for (const seg of timeline) {
    const room = maxDuration - used;
    if (room < MIN_SEGMENT) break;
    const len = segmentDuration(seg);
    capped.push(len <= room ? seg : { ...seg, end: round(seg.start + room * (seg.speed ?? 1)) });
    used += Math.min(len, room);
  }
  return capped;
}

/**
 * LLM 없이 만드는 기본 계획: 업로드 순서, 무음 제거, 사용자가 정한 길이 상한.
 * 반응형은 가장 길게 말한 구간의 앞부분을 훅으로 맨 앞에 두고, 제품 시연은 말 없는 장면을 배속한다.
 * LLM 계획이 검증에 실패했을 때의 되돌림 경로이기도 하다.
 */
export function fallbackPlan(input: PlannerInput): EditPlan {
  const { type, description, analyses, maxDuration, allowSpeedUp } = input;

  // 대본이 있고 영상에서 찾은 줄이 있으면 대본 순서대로 편집한다(AI 없이도).
  const scripted = input.script?.some((m) => m.matched) ? scriptTimeline(input.script) : [];
  if (input.script && scripted.length > 0) {
    const capped = capToDuration(scripted, maxDuration);
    const transcripts = analyses.flatMap((a) => (a.transcript ? [a.transcript] : []));
    return EditPlan.parse({
      version: 1 as const,
      type,
      description,
      clips: analyses.map((a) => a.clip),
      timeline: capped,
      maxDuration,
      captions: buildScriptCaptions(capped, input.script, transcripts),
      template: DEFAULT_TEMPLATE[type],
    });
  }

  // 말 없이 긴 시연·사용 화면은 앞부분만 쓰지 않고 클립 전체에서 골고루 뽑고, 켜져 있으면 배속한다.
  // 토킹헤드는 말하는 영상이라 소리 없는 클립은 쓰지 않는다.
  const demoIds = new Set(type === "talking-head" ? [] : analyses.filter(isDemoClip).map((a) => a.clip.id));
  const perClip = new Map<string, TimelineSegment[]>();
  for (const a of analyses) {
    if (demoIds.has(a.clip.id)) continue;
    const segs = speechSegments(a);
    if (segs.length > 0) {
      perClip.set(a.clip.id, segs);
    } else if (type === "product-demo") {
      const speed = allowSpeedUp ? DEMO_SPEED : 1;
      const share = Math.max(MIN_SEGMENT * 4, maxDuration / analyses.length);
      perClip.set(a.clip.id, spreadSegments(a.clip.id, a.clip.duration, share, speed));
    } else if (type !== "talking-head") {
      // 말 없는 짧은 B-roll 클립은 앞부분만 쓴다.
      perClip.set(a.clip.id, [{ clipId: a.clip.id, start: 0, end: round(Math.min(a.clip.duration, SILENT_CLIP_MAX)) }]);
    }
  }
  if (demoIds.size > 0) {
    // 제품 시연은 클립 수로 똑같이 나눈다. 그 밖의 유형은 (반응형은 훅도 빼고) 다른 클립이 쓰고 남은 분량을 시연 클립이 나눠 쓴다.
    const others = [...perClip.values()].flat().reduce((n, s) => n + segmentDuration(s), 0);
    const hook = type === "reaction" ? HOOK_SEC : 0;
    const share =
      type === "product-demo"
        ? Math.max(MIN_SEGMENT * 4, maxDuration / analyses.length)
        : Math.max(MIN_SEGMENT * 4, (maxDuration - others - hook) / demoIds.size);
    for (const a of analyses) {
      if (!demoIds.has(a.clip.id)) continue;
      perClip.set(a.clip.id, spreadSegments(a.clip.id, a.clip.duration, share, allowSpeedUp ? DEMO_SPEED : 1));
    }
  }
  let timeline: TimelineSegment[] = analyses.flatMap((a) => perClip.get(a.clip.id) ?? []);
  if (type === "reaction") {
    // 훅은 사람이 말하는 클립에서만 뽑는다(시연 화면에서 뽑지 않는다).
    const longest = timeline
      .filter((seg) => seg.speed === undefined && !demoIds.has(seg.clipId))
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

  // 상한을 넘으면 뒤를 자르지 않고 구간을 고르게 덜어 낸다(긴 영상도 처음부터 끝까지 쓰이게).
  const fitted = dropEvenly(timeline, maxDuration);
  const capped = capToDuration(fitted, maxDuration);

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
