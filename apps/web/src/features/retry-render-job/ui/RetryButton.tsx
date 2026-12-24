'use client';

import { useFormStatus } from 'react-dom';

import { Button } from '@/shared/ui';

import { retryRenderJobAction } from '../api/retryRenderJob.action';

interface Props {
  jobId: string;
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? '다시 시작하는 중…' : '같은 설정으로 다시 편집'}
    </Button>
  );
}

export function RetryButton({ jobId }: Props) {
  return (
    <form action={retryRenderJobAction.bind(null, jobId)}>
      <SubmitButton />
    </form>
  );
}
