import { describe, expect, it } from 'vitest';

import { createProjectSchema } from './createProjectSchema';

describe('createProjectSchema', () => {
  it('이름과 유형이 있으면 통과하고 가이드는 비워 둘 수 있다', () => {
    const r = createProjectSchema.safeParse({ name: ' 회사 릴스 ', type: 'talking-head', guidelines: '' });
    expect(r.success && r.data.name).toBe('회사 릴스');
  });

  it('이름이 없거나 유형이 없으면 막는다', () => {
    expect(createProjectSchema.safeParse({ name: '', type: 'talking-head', guidelines: '' }).success).toBe(false);
    expect(createProjectSchema.safeParse({ name: '가', type: null, guidelines: '' }).success).toBe(false);
  });

  it('-로 시작하는 이름은 CLI 옵션으로 읽히므로 막는다', () => {
    expect(createProjectSchema.safeParse({ name: '--x', type: 'reaction', guidelines: '' }).success).toBe(false);
  });
});
