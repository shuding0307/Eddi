import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '@/app';
import { AppHeader } from '@/widgets/app-header';

export const metadata: Metadata = {
  title: 'Eddi',
  description: '클립을 올리면 9:16 숏폼으로 편집해 드립니다.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body className="font-sans antialiased">
        <AppHeader />
        <main className="mx-auto w-full max-w-3xl px-5 pb-24 pt-8">{children}</main>
      </body>
    </html>
  );
}
