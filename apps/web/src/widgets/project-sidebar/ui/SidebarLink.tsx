'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { cn } from '@/shared/lib';

interface Props {
  href: string;
  children: ReactNode;
}

/** 현재 프로젝트(하위 경로 포함)면 강조한다. */
export function SidebarLink({ href, children }: Props) {
  const pathname = usePathname();
  const isActive = pathname === href || (pathname ?? '').startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'block truncate rounded-lg px-3 py-2 text-sm transition-colors',
        isActive ? 'bg-ink font-semibold text-paper' : 'text-ink/80 hover:bg-ink/5',
      )}
    >
      {children}
    </Link>
  );
}
