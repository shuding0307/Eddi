import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // `server-only` 는 react-server 조건에서만 통과한다. 테스트(node)에서는 빈 모듈로 바꾼다.
      'server-only': fileURLToPath(new URL('./vitest.server-only.ts', import.meta.url)),
    },
  },
  test: { include: ['src/**/*.test.ts'], testTimeout: 180_000 },
});
