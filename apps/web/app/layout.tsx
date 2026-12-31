import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '@/app';
import { ProjectSidebar } from '@/widgets/project-sidebar';

export const metadata: Metadata = {
  title: 'Eddi',
  description: '클립을 올리면 9:16 숏폼으로 편집해 드립니다.',
};

// 사이드바가 프로젝트 목록을 읽으므로 요청마다 그린다.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body className="font-sans antialiased">
        <div className="flex min-h-screen flex-col md:flex-row">
          <ProjectSidebar />
          <main className="mx-auto w-full min-w-0 max-w-3xl flex-1 px-5 pb-24 pt-8">{children}</main>
        </div>
      </body>
    </html>
  );
}
