'use client';

import { useRef, useState } from 'react';

import { MAX_CLIPS } from '@/shared/config';
import { cn, formatBytes } from '@/shared/lib';

interface Props {
  name: string;
  hint: string;
  hasError: boolean;
}

/** 파일 input 하나에 여러 클립을 담는다. 순서는 올린 순서이고, 빼려면 목록에서 지운다. */
export function ClipPicker({ name, hint, hasError }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);

  function sync(next: File[]) {
    setFiles(next);
    const dt = new DataTransfer();
    for (const f of next) dt.items.add(f);
    if (inputRef.current) inputRef.current.files = dt.files;
  }

  function handleAdd(added: FileList | null) {
    if (!added) return;
    sync([...files, ...Array.from(added)].slice(0, MAX_CLIPS));
  }

  function handleMove(index: number, delta: -1 | 1) {
    const next = [...files];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    sync(next);
  }

  return (
    <div className="flex flex-col gap-3">
      <label
        className={cn(
          'flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed bg-white/60 px-4 py-8 text-center transition-colors hover:border-ink/50',
          hasError ? 'border-red-400' : 'border-ink/20',
        )}
      >
        <span className="text-sm font-semibold">클릭해서 클립 선택</span>
        <span className="text-xs text-ink/60">{hint}</span>
        <input
          ref={inputRef}
          type="file"
          name={name}
          accept="video/*"
          multiple
          className="sr-only"
          onChange={(e) => handleAdd(e.currentTarget.files)}
        />
      </label>

      {files.length > 0 && (
        <ol className="flex flex-col gap-2">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${f.size}-${i}`}
              className="flex items-center gap-3 rounded-lg border border-ink/10 bg-white px-3 py-2 text-sm"
            >
              <span className="w-5 text-center text-xs font-bold text-ink/50">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs text-ink/50">{formatBytes(f.size)}</span>
              <button type="button" aria-label="위로" onClick={() => handleMove(i, -1)} className="px-1 text-ink/60 hover:text-ink">↑</button>
              <button type="button" aria-label="아래로" onClick={() => handleMove(i, 1)} className="px-1 text-ink/60 hover:text-ink">↓</button>
              <button type="button" aria-label="삭제" onClick={() => sync(files.filter((_, j) => j !== i))} className="px-1 text-ink/60 hover:text-red-600">✕</button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
