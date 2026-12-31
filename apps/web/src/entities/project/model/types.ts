import type { VideoType } from '@/entities/video-type/@x/project';

/** 프로젝트에 올린 레퍼런스 영상 한 개의 분석 요약. 영상 파일은 저장하지 않는다. */
export interface ProjectReference {
  id: string;
  name: string;
  duration: number;
  cuts: number;
  avgCutSec: number;
  structure: string;
  pacing: string;
  captions: string;
  tone: string;
  frames: string[];
}

/** `packages/core` 가 `project.json` 으로 저장하는 편집 가이드 중 화면에 쓰는 부분. */
export interface Project {
  id: string;
  name: string;
  type: VideoType;
  guidelines: string;
  maxDuration?: number;
  references: ProjectReference[];
  createdAt: string;
}
