import type { NextConfig } from 'next';

const config: NextConfig = {
  experimental: {
    // 클립 업로드가 서버 액션으로 들어온다.
    serverActions: { bodySizeLimit: '1gb' },
  },
};

export default config;
