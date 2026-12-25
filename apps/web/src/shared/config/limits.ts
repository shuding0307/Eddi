export const MAX_CLIPS = 10;
export const MAX_CLIP_MB = 500;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const DURATION_OPTIONS = [15, 30, 45, 60] as const;
export const DEFAULT_DURATION_SEC = 30;

export const CAPTION_POSITIONS = ['top', 'middle', 'bottom'] as const;
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number];
export const CAPTION_POSITION_LABEL: Record<CaptionPosition, string> = {
  top: '위',
  middle: '가운데',
  bottom: '아래',
};
export const DEFAULT_CAPTION_POSITION: CaptionPosition = 'bottom';
