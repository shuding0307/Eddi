import type { VideoType } from '@/entities/video-type/@x/render-job';

export const RENDER_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export type RenderStatus = (typeof RENDER_STATUSES)[number];

export type RenderStep = 'analyze' | 'plan' | 'edit' | 'compose';

export interface RenderJob {
  id: string;
  type: VideoType;
  description: string;
  productName?: string;
  cta?: string;
  clipNames: string[];
  /** 사용자가 정한 영상 길이 상한(초) */
  durationSec: number;
  /** 말 없는 시연 장면을 배속할지 (제품 시연) */
  speedUp: boolean;
  /** 옆으로 누운 가로 영상을 AI 로 확인해 세울지 */
  autoRotate: boolean;
  status: RenderStatus;
  step?: RenderStep;
  createdAt: string;
  finishedAt?: string;
  /** 편집 계획을 AI 가 냈는지, 규칙 기반으로 되돌아갔는지 */
  planSource?: 'planner' | 'fallback';
  aiLabel?: string;
  tokens?: { input: number; output: number };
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
