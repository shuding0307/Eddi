import { describe, expect, it } from 'vitest';

import { createRenderJobSchema, readCreateRenderJobForm } from './createRenderJobSchema';

const video = (name = 'a.mp4', type = 'video/mp4') => new File(['x'], name, { type });

function form(entries: Record<string, string | File | File[]>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
  }
  return fd;
}

describe('createRenderJobSchema', () => {
  it('정상 입력', () => {
    const r = createRenderJobSchema.safeParse(
      readCreateRenderJobForm(form({ type: 'reaction', description: '리뷰', clips: [video(), video('b.mp4')] })),
    );
    expect(r.success).toBe(true);
  });

  it('유형·설명·클립이 없으면 필드별 오류', () => {
    const r = createRenderJobSchema.safeParse(readCreateRenderJobForm(form({})));
    expect(r.success).toBe(false);
    if (!r.success) {
      const paths = r.error.issues.map((i) => i.path[0]);
      expect(paths).toEqual(expect.arrayContaining(['type', 'description', 'clips']));
    }
  });

  it('영상이 아닌 파일은 거절', () => {
    const r = createRenderJobSchema.safeParse(
      readCreateRenderJobForm(form({ type: 'talking-head', description: 'x', clips: [video('a.txt', 'text/plain')] })),
    );
    expect(r.success).toBe(false);
  });

  it('빈 선택 항목은 없는 것으로 읽는다', () => {
    const input = readCreateRenderJobForm(form({ type: 'talking-head', description: 'x', cta: '  ', clips: [video()] }));
    expect(input.cta).toBeUndefined();
  });
});
