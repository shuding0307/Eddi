import tseslint from 'typescript-eslint';

const LAYERS = ['app', 'pages', 'widgets', 'features', 'entities', 'shared'];

// 슬라이스 안쪽 파일을 직접 가져오는 것을 막는다. public API(index.ts), 서버 전용 진입점(server),
// entities 간 타입 참조(@x)만 허용한다.
const DEEP_IMPORT = {
  regex: '^@/(?:pages|widgets|features|entities)/[^/]+/(?!server$|@x/)|^@/shared/[^/]+/',
  message: '슬라이스는 index.ts(public API)를 통해서만 import 한다.',
};

function restrictionsFor(layer) {
  const above = LAYERS.slice(0, LAYERS.indexOf(layer));
  const patterns = [DEEP_IMPORT];
  if (above.length > 0) {
    patterns.push({
      regex: `^@/(?:${above.join('|')})(?:/|$)`,
      message: `${layer} 레이어는 위 레이어를 import 할 수 없다. (app → pages → widgets → features → entities → shared)`,
    });
  }
  // 같은 레이어의 다른 슬라이스 금지. 슬라이스 안에서는 상대경로를 쓰므로, 같은 레이어 alias import 는 모두 다른 슬라이스다.
  if (layer !== 'app' && layer !== 'shared') {
    patterns.push({
      regex: `^@/${layer}/[^/]+(?:/(?!@x/).*)?$`,
      message: '같은 레이어의 다른 슬라이스를 import 할 수 없다. 위 레이어에서 조립하거나 entities 는 @x 를 쓴다.',
    });
  }
  return { patterns };
}

export default tseslint.config(
  { ignores: ['.next/**', 'next-env.d.ts', 'node_modules/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['warn', { allow: ['error', 'warn'] }],
    },
  },
  ...LAYERS.map((layer) => ({
    files: [`src/${layer}/**/*.{ts,tsx}`],
    rules: { 'no-restricted-imports': ['error', restrictionsFor(layer)] },
  })),
);
