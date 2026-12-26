'use client';

import { useFormStatus } from 'react-dom';

import { MAX_HOOK_LENGTH, MAX_PROMPT_LENGTH } from '@/shared/config';
import { Button } from '@/shared/ui';

import { retryRenderJobAction } from '../api/retryRenderJob.action';

interface Props {
  jobId: string;
  /** 이전에 적은 추가 요청. 칸에 미리 채워 둔다. */
  initialPrompt?: string;
  /** 지금 영상에 쓰인 후킹 문구. 칸에 미리 채워 둔다. */
  initialHook?: string;
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? '다시 시작하는 중…' : '다시 편집'}
    </Button>
  );
}

/** 같은 클립·설정으로 다시 편집한다. AI 에게 바라는 점을 적으면 이번 편집에 반영된다. */
export function RetryForm({ jobId, initialPrompt, initialHook }: Props) {
  return (
    <form action={retryRenderJobAction.bind(null, jobId)} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">후킹 문구</span>
        <input
          name="hookText"
          maxLength={MAX_HOOK_LENGTH}
          defaultValue={initialHook}
          placeholder="비워 두면 AI 가 만들어요"
          className="w-full rounded-lg border border-ink/20 bg-white px-3 py-2 text-sm outline-none focus:border-ink"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">AI 에게 요청 (선택)</span>
        <textarea
          name="prompt"
          rows={3}
          maxLength={MAX_PROMPT_LENGTH}
          defaultValue={initialPrompt}
          placeholder="예) 마지막 장면은 빼고, 배터리 용량을 강조해 줘"
          className="w-full rounded-lg border border-ink/20 bg-white px-3 py-2 text-sm outline-none focus:border-ink"
        />
        <span className="text-xs text-ink/50">
          구간 선택, 강조할 단어에 반영돼요. 영상 길이와 유형 규칙은 바뀌지 않아요. AI 키가 없으면 반영되지
          않아요.
        </span>
      </label>
      <div>
        <SubmitButton />
      </div>
    </form>
  );
}
