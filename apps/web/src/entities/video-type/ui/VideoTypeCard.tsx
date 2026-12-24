import { cn } from '@/shared/lib';

import type { VideoTypeInfo } from '../model/videoTypes';

interface Props {
  info: VideoTypeInfo;
  isSelected: boolean;
}

export function VideoTypeCard({ info, isSelected }: Props) {
  return (
    <div
      className={cn(
        'flex h-full flex-col gap-1 rounded-xl border p-4 transition-colors',
        isSelected ? 'border-ink bg-white ring-1 ring-ink' : 'border-ink/15 bg-white/60 hover:border-ink/40',
      )}
    >
      <span className="text-base font-bold">{info.label}</span>
      <span className="text-sm leading-snug text-ink/70">{info.summary}</span>
    </div>
  );
}
