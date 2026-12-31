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
      readCreateRenderJobForm(form({ type: 'reaction', description: '리뷰', durationSec: '30', clips: [video(), video('b.mp4')] })),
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
      readCreateRenderJobForm(form({ type: 'talking-head', description: 'x', durationSec: '30', clips: [video('a.txt', 'text/plain')] })),
    );
    expect(r.success).toBe(false);
  });

  it('영상 길이는 정해진 값만 받는다', () => {
    const parse = (sec: string) =>
      createRenderJobSchema.safeParse(
        readCreateRenderJobForm(form({ type: 'talking-head', description: 'x', durationSec: sec, clips: [video()] })),
      );
    expect(parse('45').success).toBe(true);
    expect(parse('47').success).toBe(false);
  });

  it('체크박스: 배속과 자동 회전은 모든 유형에서 체크했을 때만 켜진다', () => {
    const read = (type: string, extra: Record<string, string>) =>
      readCreateRenderJobForm(form({ type, description: 'x', durationSec: '30', clips: [video()], ...extra }));
    expect(read('product-demo', { speedUp: 'on' }).speedUp).toBe(true);
    expect(read('reaction', { speedUp: 'on' }).speedUp).toBe(true);
    expect(read('talking-head', { speedUp: 'on' }).speedUp).toBe(true);
    expect(read('product-demo', {}).speedUp).toBe(false);
    expect(read('talking-head', {}).speedUp).toBe(false);
    expect(read('talking-head', { autoRotate: 'on' }).autoRotate).toBe(true);
    expect(read('talking-head', {}).autoRotate).toBe(false);
  });

  it('빈 선택 항목은 없는 것으로 읽는다', () => {
    const input = readCreateRenderJobForm(form({ type: 'talking-head', description: 'x', durationSec: '30', cta: '  ', clips: [video()] }));
    expect(input.cta).toBeUndefined();
  });

  it('자막 위치는 기본이 아래이고 정해진 값만 받는다', () => {
    const base = { type: 'reaction', description: '리뷰', durationSec: '30', clips: [video()] };
    expect(readCreateRenderJobForm(form(base)).captionPosition).toBe('bottom');
    const parse = (position: string) =>
      createRenderJobSchema.safeParse(readCreateRenderJobForm(form({ ...base, captionPosition: position }))).success;
    expect(parse('top')).toBe(true);
    expect(parse('left')).toBe(false);
  });

  it('자막 서체는 기본이 Pretendard 이고 번들 서체만 받는다', () => {
    const base = { type: 'reaction', description: '리뷰', durationSec: '30', clips: [video()] };
    expect(readCreateRenderJobForm(form(base)).captionFont).toBe('pretendard');
    const parse = (name: string) =>
      createRenderJobSchema.safeParse(readCreateRenderJobForm(form({ ...base, captionFont: name }))).success;
    expect(parse('jua')).toBe(true);
    expect(parse('Comic Sans')).toBe(false);
  });

  it('후킹 문구는 선택이고 길이 제한이 있다', () => {
    const base = { type: 'reaction', description: '리뷰', durationSec: '30', clips: [video()] };
    const parse = (hook: string) => createRenderJobSchema.safeParse(readCreateRenderJobForm(form({ ...base, hookText: hook })));
    expect(readCreateRenderJobForm(form(base)).hookText).toBeUndefined();
    expect(readCreateRenderJobForm(form({ ...base, hookText: '   ' })).hookText).toBeUndefined();
    expect(parse('이거 모르면 손해').success).toBe(true);
    expect(parse('가'.repeat(31)).success).toBe(false);
  });

  it('참고 이미지는 선택이고 이미지 파일만, 4장까지', () => {
    const base = { type: 'reaction', description: '리뷰', durationSec: '30', clips: [video()] };
    const image = (name = 'a.png') => new File(['x'], name, { type: 'image/png' });
    const parse = (references: File[]) =>
      createRenderJobSchema.safeParse(readCreateRenderJobForm(form({ ...base, references })));
    expect(readCreateRenderJobForm(form(base)).references).toEqual([]);
    expect(parse([image()]).success).toBe(true);
    expect(parse([image(), image('b.png'), image('c.png'), image('d.png')]).success).toBe(true);
    expect(parse([image(), image(), image(), image(), image()]).success).toBe(false);
    expect(parse([video('x.mp4')]).success).toBe(false);
  });

  it('대본은 선택이고 길이 제한이 없다', () => {
    const base = { type: 'talking-head', description: '리뷰', durationSec: '30', clips: [video()] };
    expect(readCreateRenderJobForm(form(base)).script).toBeUndefined();
    expect(readCreateRenderJobForm(form({ ...base, script: '   ' })).script).toBeUndefined();
    const long = '안녕하세요 오늘은 보조배터리를 소개할게요.\n'.repeat(500);
    const parsed = createRenderJobSchema.safeParse(readCreateRenderJobForm(form({ ...base, script: long })));
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.script).toBe(long.trim());
  });
});
