import { describe, expect, it } from 'vitest';

import { formatBytes } from './formatBytes';

describe('formatBytes', () => {
  it('KB 와 MB 로 나눠 표시한다', () => {
    expect(formatBytes(500)).toBe('1KB');
    expect(formatBytes(2048)).toBe('2KB');
    expect(formatBytes(5.5 * 1024 * 1024)).toBe('5.5MB');
  });
});
