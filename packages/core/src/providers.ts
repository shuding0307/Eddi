import type { SilenceRange } from "./analyze.js";
import type { ScriptMatch } from "./script.js";
import type { Clip, Turn, VideoType } from "./schema.js";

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
  /** hint: 사용자가 적은 영상 설명 */
  describe(clip: Clip, hint?: string): Promise<FrameDescription>;
}

export type Orientation = {
  clipId: string;
  /** 화면을 똑바로 세우려면 시계 방향으로 돌려야 하는 각도 */
  turn: Turn;
  reason?: string;
};

export interface OrientationDetector {
  detect(clip: Clip): Promise<Orientation>;
}

export type ClipAnalysis = {
  clip: Clip;
  silence: SilenceRange[];
  transcript?: Transcript;
  frames?: FrameDescription;
};

/** AI 에 보여 주는 참고 이미지. 사용자가 원하는 결과의 모습(장면 구성, 자막 스타일 등)을 보여 준다. */
export type ReferenceImage = { mimeType: "image/jpeg"; data: string };

export type PlannerInput = {
  type: VideoType;
  description: string;
  analyses: ClipAnalysis[];
  /** 사용자가 정한 영상 길이 상한(초). 이 길이에 가깝게 만들되 넘기지 않는다. */
  maxDuration: number;
  /** 말 없는 시연 장면을 배속해도 되는지. 제품 시연에서만 켠다. */
  allowSpeedUp?: boolean;
  /** 사용자가 준 대본과 영상 속 말을 맞춰 본 결과. 있으면 대본 순서대로 편집한다. */
  script?: ScriptMatch[];
  /** 사용자가 올린 참고 이미지. AI 편집 계획에서만 쓴다. */
  references?: ReferenceImage[];
  /** 사용자가 다시 편집하면서 적은 추가 요청. 유형 규칙·길이 상한을 바꾸지는 못한다. */
  instructions?: string;
  /** 이전 시도의 검증 오류. 재시도할 때 모델이 같은 실수를 반복하지 않도록 전달한다. */
  feedback?: string[];
};

/** 반환값은 검증 전 JSON 이다. 호출 측에서 EditPlan 스키마로 검증한다. */
export interface PlannerProvider {
  plan(input: PlannerInput): Promise<unknown>;
}
