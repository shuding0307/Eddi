import { applyCorrections, transcriptLines, withEmphasis } from "./claude/planner.js";
import { buildCaptions } from "./fallback.js";
import type { Transcript } from "./providers.js";
import { type Caption, EditPlan, type TimelineSegment, segmentDuration } from "./schema.js";

/** 같은 말을 다시 한 구간 하나. 원본 클립 기준 초 단위. */
export type RetakeCandidate = {
  clipId: string;
  start: number;
  end: number;
  text: string;
};

/** 비슷한 말이 반복된 묶음. 사람이 어느 테이크를 살릴지 고른다. */
export type RetakeGroup = {
  id: string;
  candidates: RetakeCandidate[];
  /** AI(규칙)가 기본으로 고른 후보 번호 */
  picked: number;
};

const LINE_GAP = 0.5;
/** 같은 말 반복은 가까이서 일어난다. 이 줄 수 안에서만 비교한다. */
const WINDOW = 4;
const MIN_CHARS = 4;
const SIMILARITY = 0.6;
const PAD_BEFORE = 0.1;
const PAD_AFTER = 0.2;
const MIN_SEGMENT = 0.3;

const round = (n: number) => Math.round(n * 1000) / 1000;

const normalize = (s: string) => s.replace(/[\s.,!?…~"'“”‘’-]+/gu, "").toLowerCase();

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** 글자 2개 단위 Dice 계수(0~1). */
export function similarity(a: string, b: string): number {
  const x = normalize(a);
  const y = normalize(b);
  if (x.length < 2 || y.length < 2) return x === y ? 1 : 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let hit = 0;
  for (const [g, n] of bx) hit += Math.min(n, by.get(g) ?? 0);
  return (2 * hit) / (x.length - 1 + (y.length - 1));
}

/** 더듬거리다 다시 시작한 경우("오늘은 이 제" → "오늘은 이 제품을 …")는 앞부분이 같다. */
function isRestart(a: string, b: string): boolean {
  const x = normalize(a);
  const y = normalize(b);
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 3 && long.startsWith(short);
}

function similar(a: string, b: string): boolean {
  if (normalize(a).length < MIN_CHARS && normalize(b).length < MIN_CHARS) return false;
  return isRestart(a, b) || similarity(a, b) >= SIMILARITY;
}

/** 가장 잘 말한 테이크: 마지막 것, 단 가장 긴 것의 80% 미만(말이 끊긴 것)은 건너뛴다. */
function defaultPick(candidates: RetakeCandidate[]): number {
  const longest = Math.max(...candidates.map((c) => normalize(c.text).length));
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (normalize(candidates[i]!.text).length >= longest * 0.8) return i;
  }
  return candidates.length - 1;
}

/** 대본에서 비슷한 말이 가까이 반복된 곳을 묶어 낸다. 클립은 영상에 나오는 순서로 넘긴다. */
export function detectRetakes(transcripts: Transcript[], durations: Map<string, number>): RetakeGroup[] {
  const lines = transcripts.flatMap((t) => transcriptLines(t, LINE_GAP).map((l) => ({ clipId: t.clipId, ...l })));

  const parent = lines.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < Math.min(lines.length, i + 1 + WINDOW); j++) {
      if (similar(lines[i]!.text, lines[j]!.text)) parent[find(j)] = find(i);
    }
  }

  const buckets = new Map<number, number[]>();
  lines.forEach((_, i) => {
    const root = find(i);
    buckets.set(root, [...(buckets.get(root) ?? []), i]);
  });

  const groups: RetakeGroup[] = [];
  for (const members of buckets.values()) {
    if (members.length < 2) continue;
    const candidates = members.map((i) => {
      const l = lines[i]!;
      return {
        clipId: l.clipId,
        start: round(Math.max(0, l.start - PAD_BEFORE)),
        end: round(Math.min(durations.get(l.clipId) ?? l.end + PAD_AFTER, l.end + PAD_AFTER)),
        text: l.text,
      };
    });
    groups.push({ id: `g${groups.length + 1}`, candidates, picked: defaultPick(candidates) });
  }
  return groups;
}

type Range = { start: number; end: number };

function subtract(ranges: Range[], cut: Range): Range[] {
  return ranges.flatMap((r) => {
    if (cut.end <= r.start || cut.start >= r.end) return [r];
    const out: Range[] = [];
    if (cut.start > r.start) out.push({ start: r.start, end: cut.start });
    if (cut.end < r.end) out.push({ start: cut.end, end: r.end });
    return out;
  });
}

function union(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1e-6) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/**
 * 묶음마다 고른 후보만 남기고 나머지 테이크 구간을 타임라인에서 뺀다. 고른 후보가 계획에서 빠져 있었다면 넣는다.
 * 자막은 바뀐 타임라인에 맞춰 대본에서 다시 만들고, 길이가 상한을 넘으면 뒤에서부터 줄인다.
 * `choices` 에 없는 묶음은 `picked`(기본 선택)를 쓴다. 토킹헤드는 말 순서가 원본 순서이므로 클립 순서·시간 순서로 정렬한다.
 */
export function applyRetakeChoices(
  plan: EditPlan,
  groups: RetakeGroup[],
  choices: Record<string, number>,
  transcripts: Transcript[],
): EditPlan {
  const byClip = new Map<string, Range[]>(plan.clips.map((c) => [c.id, []]));
  for (const seg of plan.timeline) byClip.get(seg.clipId)?.push({ start: seg.start, end: seg.end });

  for (const group of groups) {
    const pick = choices[group.id] ?? group.picked;
    const chosen = group.candidates[pick];
    if (!chosen) throw new Error(`${group.id}: 후보 ${pick} 가 없습니다`);
    group.candidates.forEach((c, i) => {
      if (i === pick) return;
      const ranges = byClip.get(c.clipId);
      if (ranges) byClip.set(c.clipId, subtract(ranges, c));
    });
    byClip.get(chosen.clipId)?.push({ start: chosen.start, end: chosen.end });
  }

  let timeline: TimelineSegment[] = plan.clips.flatMap((clip) =>
    union(byClip.get(clip.id) ?? [])
      .filter((r) => r.end - r.start >= MIN_SEGMENT)
      .map((r) => ({ clipId: clip.id, start: round(r.start), end: round(r.end) })),
  );

  const limit = plan.maxDuration ?? 60;
  let total = timeline.reduce((sum, s) => sum + segmentDuration(s), 0);
  while (total > limit + 1e-6 && timeline.length > 0) {
    const last = timeline[timeline.length - 1]!;
    const over = total - limit;
    if (segmentDuration(last) - over >= MIN_SEGMENT) {
      timeline = [...timeline.slice(0, -1), { ...last, end: round(last.end - over) }];
      break;
    }
    timeline = timeline.slice(0, -1);
    total -= segmentDuration(last);
  }

  return EditPlan.parse({ ...plan, timeline, captions: rebuildCaptions(plan, timeline, transcripts) });
}

/** 컷 구간이 바뀌었을 때 자막을 대본에서 다시 만든다. 계획에 저장된 용어 교정과 강조 단어는 유지한다. */
export function rebuildCaptions(plan: EditPlan, timeline: TimelineSegment[], transcripts: Transcript[]): Caption[] {
  const hints = plan.captionHints;
  const fixed = transcripts.map((t) => (hints ? applyCorrections(t, hints.corrections) : t));
  return withEmphasis(buildCaptions(fixed, timeline), hints?.emphasis ?? []);
}
