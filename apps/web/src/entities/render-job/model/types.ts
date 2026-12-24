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
  status: RenderStatus;
  step?: RenderStep;
  createdAt: string;
  finishedAt?: string;
  /** 편집 계획을 AI 가 냈는지, 규칙 기반으로 되돌아갔는지 */
  planSource?: 'planner' | 'fallback';
  aiLabel?: string;
  tokens?: { input: number; output: number };
  error?: string;
}

export const STEP_LABEL: Record<RenderStep, string> = {
  analyze: '클립 분석 (무음·음성 인식)',
  plan: '편집 계획',
  edit: '컷 편집',
  compose: '자막·카드 합성',
};
