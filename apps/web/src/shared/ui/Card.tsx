import type { HTMLAttributes } from 'react';

import { cn } from '@/shared/lib';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-xl border border-ink/10 bg-white p-5', className)} {...rest} />;
}
