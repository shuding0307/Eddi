import { describe, expect, it } from 'vitest';

import { parseCliLine } from './parseCliOutput';

describe('parseCliLine', () => {
  it('단계 줄', () => {
    expect(parseCliLine('[edit]')).toEqual({ step: 'edit' });
    expect(parseCliLine('[unknown]')).toBeUndefined();
  });

  it('계획 출처', () => {
    expect(parseCliLine('계획: /tmp/a.plan.json (fallback)')).toEqual({ planSource: 'fallback' });
  });

  it('AI·STT 표시와 토큰', () => {
    expect(parseCliLine('AI: gemini (gemini-3.8-flash) / STT: whisper.cpp (local)')).toEqual({
      aiLabel: 'gemini (gemini-3.8-flash)',
    });
    expect(parseCliLine('토큰: 입력 943 / 출력 1186 (호출 1회)')).toEqual({
      tokens: { input: 943, output: 1186 },
    });
  });

  it('참고 줄은 안내로', () => {
    expect(parseCliLine('참고: clip1: 화면을 시계 방향 270° 돌려 세웠어요')).toEqual({
      note: 'clip1: 화면을 시계 방향 270° 돌려 세웠어요',
    });
  });

  it('반복 테이크 검토 수', () => {
    expect(parseCliLine('검토: 2')).toEqual({ reviewCount: 2 });
  });

  it('상관없는 줄은 무시', () => {
    expect(parseCliLine('출력: /tmp/out.mp4')).toBeUndefined();
  });
});
