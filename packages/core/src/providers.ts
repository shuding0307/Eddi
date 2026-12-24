import type { SilenceRange } from "./analyze.js";
import type { Clip, VideoType } from "./schema.js";

export type Word = { text: string; start: number; end: number };

export type Transcript = {
  clipId: string;
  language: string;
  text: string;
  words: Word[];
};

export type SttInput = {
  clip: Clip;
  /** 사용자가 적은 영상 설명. 제품명·고유명사 인식 힌트로 쓴다. */
  hint?: string;
};

export interface SttProvider {
  transcribe(input: SttInput): Promise<Transcript>;
}

export type FrameDescription = {
  clipId: string;
  /** 샘플 프레임을 보고 요약한 장면 설명 */
  summary: string;
};

export interface FrameDescriber {
  describe(clip: Clip): Promise<FrameDescription>;
}

export type ClipAnalysis = {
  clip: Clip;
  silence: SilenceRange[];
  transcript?: Transcript;
  frames?: FrameDescription;
};

export type PlannerInput = {
  type: VideoType;
  description: string;
  analyses: ClipAnalysis[];
  maxDuration: number;
};

/** 반환값은 검증 전 JSON 이다. 호출 측에서 EditPlan 스키마로 검증한다. */
export interface PlannerProvider {
  plan(input: PlannerInput): Promise<unknown>;
}
