import { fallbackPlan } from "./fallback.js";
import type {
  FrameDescriber,
  FrameDescription,
  Orientation,
  OrientationDetector,
  PlannerInput,
  PlannerProvider,
  ReferenceAnalysis,
  ReferenceAnalyzeInput,
  ReferenceAnalyzer,
  SttInput,
  SttProvider,
  Transcript,
} from "./providers.js";
import type { Clip } from "./schema.js";

/** 클립 id 별로 미리 정한 대본을 돌려준다. 없으면 빈 대본. */
export class MockStt implements SttProvider {
  constructor(private readonly transcripts: Record<string, Transcript> = {}) {}

  async transcribe({ clip }: SttInput): Promise<Transcript> {
    return (
      this.transcripts[clip.id] ?? { clipId: clip.id, language: "ko", text: "", words: [] }
    );
  }
}

export class MockFrameDescriber implements FrameDescriber {
  async describe(clip: Clip, _hint?: string): Promise<FrameDescription> {
    return { clipId: clip.id, summary: `mock summary of ${clip.id}` };
  }
}

/** 항상 "돌릴 필요 없음". 키 없이 파이프라인을 돌릴 때 쓴다. */
export class MockOrientationDetector implements OrientationDetector {
  async detect(clip: Clip): Promise<Orientation> {
    return { clipId: clip.id, turn: 0 };
  }
}

/** 규칙 기반 계획을 그대로 돌려주는 Planner. 키 없이 파이프라인을 끝까지 돌릴 때 쓴다. */
export class MockPlanner implements PlannerProvider {
  async plan(input: PlannerInput): Promise<unknown> {
    return fallbackPlan(input);
  }
}

/** AI 없이 측정값(컷 수, 평균 컷 길이)만 쓰고 서술 항목은 비워 둔다. */
export class MockReferenceAnalyzer implements ReferenceAnalyzer {
  async analyze(_input: ReferenceAnalyzeInput): Promise<ReferenceAnalysis> {
    return { structure: "", pacing: "", captions: "", tone: "" };
  }
}
