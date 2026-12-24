import type { ButtonHTMLAttributes } from 'react';

import { cn } from '@/shared/lib';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost';
}

export function Button({ variant = 'primary', className, ...rest }: Props) {
  return (
    <button
      className={cn(
        'inline-flex h-11 items-center justify-center rounded-lg px-5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-ink text-paper hover:bg-ink/85',
        variant === 'ghost' && 'text-ink hover:bg-ink/5',
        className,
      )}
      {...rest}
    />
  );
}
