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

/** 레퍼런스 영상을 보고 AI 가 쓰는 스타일 요약. AI 가 없으면 모두 빈 문자열. */
export type ReferenceAnalysis = {
  /** 훅·전개·마무리 구성 */
  structure: string;
  /** 컷 리듬과 화면 전환, 배속 */
  pacing: string;
  /** 자막 스타일·위치·밀도·강조 방식 */
  captions: string;
  /** 말투와 분위기 */
  tone: string;
};

export type ReferenceAnalyzeInput = {
  clip: Clip;
  /** 시간 순서대로 뽑은 대표 프레임(JPEG) */
  frames: Buffer[];
  /** 측정한 컷 전환 횟수와 평균 컷 길이(초) */
  cuts: number;
  avgCutSec: number;
};

export interface ReferenceAnalyzer {
  analyze(input: ReferenceAnalyzeInput): Promise<ReferenceAnalysis>;
}

export type ClipAnalysis = {
  clip: Clip;
  silence: SilenceRange[];
  transcript?: Transcript;
  frames?: FrameDescription;
};

/** AI 에 보여 주는 참고 이미지. 사용자가 원하는 결과의 모습(장면 구성, 자막 스타일 등)을 보여 준다. */
export type ReferenceImage = { mimeType: "image/jpeg"; data: string };

/** 프로젝트의 편집 가이드. 레퍼런스 영상은 올릴 때 분석한 요약과 대표 프레임으로 전달한다. */
export type PlannerGuide = {
  name: string;
  guidelines: string;
  references: {
    name: string;
    duration: number;
    cuts: number;
    avgCutSec: number;
    structure: string;
    pacing: string;
    captions: string;
    tone: string;
  }[];
  /** 레퍼런스 대표 프레임. 참고 이미지보다 앞에 붙는다. */
  frames: ReferenceImage[];
};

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
  /** 프로젝트의 편집 가이드라인과 레퍼런스 영상 요약. 있으면 그 스타일에 맞춰 계획한다. */
  guide?: PlannerGuide;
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
