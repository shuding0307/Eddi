export const VIDEO_TYPES = ['talking-head', 'reaction', 'product-demo'] as const;
export type VideoType = (typeof VIDEO_TYPES)[number];

export interface VideoTypeInfo {
  id: VideoType;
  label: string;
  summary: string;
  clipHint: string;
}

export const VIDEO_TYPE_INFO: Record<VideoType, VideoTypeInfo> = {
  'talking-head': {
    id: 'talking-head',
    label: '토킹헤드',
    summary: '카메라를 보고 말하는 영상. 무음과 군더더기를 잘라 말의 흐름을 살립니다.',
    clipHint: '말하는 클립을 순서대로 올려 주세요.',
  },
  reaction: {
    id: 'reaction',
    label: '반응형',
    summary: '얼굴 반응과 사용 장면을 섞은 영상. 가장 인상적인 반응 장면을 잘라 맨 앞에 훅으로 넣고, 말 없는 긴 사용 장면은 골고루 뽑아 배속해요.',
    clipHint: '얼굴 반응 클립과 사용 장면 클립을 함께 올려 주세요.',
  },
  'product-demo': {
    id: 'product-demo',
    label: '제품 시연',
    summary: '제품을 보여 주는 영상. 도입, 시연, 결과 순서로 정리하고 말 없는 시연 장면은 배속으로 빠르게 보여 줘요.',
    clipHint: '시연 장면 클립을 여러 개 올려 주세요. 말이 없어도 됩니다.',
  },
};

export function isVideoType(value: unknown): value is VideoType {
  return typeof value === 'string' && (VIDEO_TYPES as readonly string[]).includes(value);
}
