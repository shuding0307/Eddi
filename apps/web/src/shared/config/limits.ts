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

export const CAPTION_FONTS = ['pretendard', 'black-han-sans', 'jua', 'suit', 'paperlogy', 's-core-dream', 'neujot', 'gamdasal'] as const;
export type CaptionFont = (typeof CAPTION_FONTS)[number];
export const CAPTION_FONT_LABEL: Record<CaptionFont, string> = {
  pretendard: 'Pretendard',
  'black-han-sans': '블랙한산스',
  jua: '주아',
  suit: 'SUIT',
  paperlogy: '페이퍼로지',
  's-core-dream': '에스코어드림',
  neujot: '느좋체',
  gamdasal: '감다살체',
};
export const DEFAULT_CAPTION_FONT: CaptionFont = 'pretendard';

export const MAX_HOOK_LENGTH = 30;

export const MAX_REFERENCES = 4;
export const MAX_REFERENCE_MB = 8;

/** 수정 요청: 한 번에 보낼 수 있는 수와 한 줄 길이 (core 의 MAX_NOTES·MAX_NOTE_CHARS 와 같아야 한다) */
export const MAX_REVISE_NOTES = 10;
export const MAX_NOTE_CHARS = 200;
