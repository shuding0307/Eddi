import type { VideoType } from '@/entities/video-type/@x/render-job';
import type { CaptionFont, CaptionPosition } from '@/shared/config';

/**
 * `review` 는 반복 테이크 선택, `review-cuts`·`review-captions` 는 단계별 확인(컷 → 자막)에서 사람을 기다리는 상태다.
 * 자동 진행(`autoProceed`)이면 `review-*` 에서 멈추지 않고 `done` 까지 간다.
 */
export const RENDER_STATUSES = [
  'queued',
  'running',
  'review',
  'review-cuts',
  'review-captions',
  'done',
  'failed',
  'canceled',
] as const;
export type RenderStatus = (typeof RENDER_STATUSES)[number];

export type RenderStep = 'analyze' | 'plan' | 'edit' | 'compose';

/** 사람의 확인을 기다리는 상태인지 */
export const isReviewStatus = (status: RenderStatus) =>
  status === 'review' || status === 'review-cuts' || status === 'review-captions';

/** 화면에 표시한 수정 요청 하나. 동그라미 좌표는 화면 크기에 대한 비율(반지름은 화면 너비 기준). */
export interface ReviseNote {
  time: number;
  text: string;
  circle?: { x: number; y: number; r: number };
}

/** 요청 하나가 어떻게 반영됐는지 */
export interface ReviseResult {
  time: number;
  text: string;
  applied: boolean;
  message: string;
}

/** 쌓인 버전 하나. 첫 완성본이 v1 이다. */
export interface JobVersion {
  n: number;
  createdAt: string;
  /** 이 버전을 만든 수정 요청. v1 과 되돌린 버전은 빈 배열 */
  results: ReviseResult[];
  /** 이전 버전으로 되돌려 만든 버전이면 그 번호 */
  restoredFrom?: number;
}

export interface RenderJob {
  id: string;
  /** 작업이 속한 프로젝트. 프로젝트가 생기기 전에 만든 작업은 없다 */
  projectId?: string;
  type: VideoType;
  description: string;
  productName?: string;
  cta?: string;
  /** 사용자가 정한 후킹 문구. 없으면 AI 가 만든다 */
  hookText?: string;
  clipNames: string[];
  /** 사용자가 올린 참고 이미지 파일 이름. AI 가 원하는 결과의 모습을 참고한다 */
  referenceNames?: string[];
  /** 사용자가 정한 영상 길이 상한(초) */
  durationSec: number;
  /** 단계마다 멈추지 않고 완성본까지 자동으로 진행할지. 없으면(이전 작업) 자동 진행으로 본다 */
  autoProceed?: boolean;
  /** 말 없는 시연 장면을 배속할지 (제품 시연) */
  speedUp: boolean;
  /** 옆으로 누운 가로 영상을 AI 로 확인해 세울지 */
  autoRotate: boolean;
  /** 자막 세로 위치 */
  captionPosition: CaptionPosition;
  /** 자막·카드 서체 */
  captionFont: CaptionFont;
  status: RenderStatus;
  step?: RenderStep;
  /** 수정 요청을 반영한 적이 있으면 버전 목록(오래된 것부터). 마지막이 지금 영상이다 */
  versions?: JobVersion[];
  /** 수정 요청을 반영하는 중인지. 실패하거나 취소하면 직전 버전으로 돌아간다 */
  revising?: boolean;
  /** 마지막 수정 요청이 새 버전을 만들지 못했을 때 알려 줄 말 */
  reviseError?: string;
  createdAt: string;
  finishedAt?: string;
  /** 편집 계획을 AI 가 냈는지, 규칙 기반으로 되돌아갔는지 */
  planSource?: 'planner' | 'fallback';
  aiLabel?: string;
  tokens?: { input: number; output: number };
  /** 같은 말을 반복한 곳의 수. 0보다 크면 편집 계획 뒤에 사람이 테이크를 고르는 검토 단계를 거친다 */
  reviewCount?: number;
  /** 사용자가 준 대본. 있으면 영상 속 말과 맞춰 대본 순서·문장대로 편집한다 */
  script?: string;
  /** 다시 편집할 때 사용자가 AI 에게 적은 추가 요청 */
  prompt?: string;
  /** 편집 중 알려 줄 일 (예: 화면을 돌려 세운 클립) */
  notes?: string[];
  /** 다시 편집으로 만든 작업이면 원본 작업 id */
  retryOf?: string;
  error?: string;
}

export const STEP_LABEL: Record<RenderStep, string> = {
  analyze: '클립 분석 (무음·음성 인식)',
  plan: '편집 계획',
  edit: '컷 편집',
  compose: '자막·카드 합성',
};

/** 같은 말을 다시 한 구간 하나. 원본 클립 기준 초 단위. */
export interface RetakeCandidate {
  clipId: string;
  start: number;
  end: number;
  text: string;
}

/** 비슷한 말이 반복된 묶음. 사람이 어느 테이크를 살릴지 고른다. */
export interface RetakeGroup {
  id: string;
  candidates: RetakeCandidate[];
  /** 기본으로 고른 후보 번호 */
  picked: number;
}

export interface ReviewState {
  groups: RetakeGroup[];
  choices: Record<string, number>;
}

/** 확인 화면에 보여 주는 편집 계획의 한 구간. `index` 는 계획의 타임라인 번호(0부터). */
export interface PlanSegment {
  index: number;
  clipId: string;
  start: number;
  end: number;
  speed?: number;
  /** 이 구간 안에서 한 말(음성 인식 결과). 없으면 빈 문자열 */
  text: string;
}

export interface PlanCaption {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface PlanView {
  segments: PlanSegment[];
  captions: PlanCaption[];
}
