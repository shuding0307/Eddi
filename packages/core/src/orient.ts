import type { Clip, Turn } from "./schema.js";

/** 시계 방향 `turn` 도 돌리는 FFmpeg 필터. 돌릴 필요가 없으면 빈 문자열. */
export function turnFilter(turn: Turn | undefined): string {
  switch (turn) {
    case 90:
      return "transpose=1";
    case 180:
      return "transpose=1,transpose=1";
    case 270:
      return "transpose=2";
    default:
      return "";
  }
}

/** 보정 회전을 클립에 기록하고, 90·270 도면 width·height 를 보정 뒤 기준으로 바꾼다. */
export function applyTurn(clip: Clip, turn: Turn): Clip {
  if (turn === 0) return clip;
  const swap = turn === 90 || turn === 270;
  return {
    ...clip,
    turn,
    width: swap ? clip.height : clip.width,
    height: swap ? clip.width : clip.height,
  };
}
