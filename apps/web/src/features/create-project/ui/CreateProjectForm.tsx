'use client';

import { startTransition, useActionState, useState } from 'react';
import type { FormEvent } from 'react';

import { MAX_GUIDELINES_LENGTH, MAX_PROJECT_NAME_LENGTH } from '@/entities/project';
import { VIDEO_TYPES, VIDEO_TYPE_INFO, VideoTypeCard } from '@/entities/video-type';
import type { VideoType } from '@/entities/video-type';
import { Button, Field } from '@/shared/ui';

import { createProjectAction, type CreateProjectState } from '../api/createProject.action';

const INITIAL: CreateProjectState = {};
const inputClass =
  'w-full rounded-lg border border-ink/20 bg-white px-3 py-2.5 text-sm outline-none focus:border-ink';

export function CreateProjectForm() {
  const [state, formAction, isPending] = useActionState(createProjectAction, INITIAL);
  const [type, setType] = useState<VideoType | undefined>();
  const errors = state.fieldErrors ?? {};

  // 서버 액션 `action=` 은 제출 뒤 폼을 비운다. 검증 오류 때 입력이 사라지지 않게 직접 제출한다.
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-8">
      <Field label="프로젝트 이름" hint="회사, 캠페인, 채널처럼 편집 방식이 같은 일감 단위로 만들어 주세요." error={errors.name}>
        <input name="name" maxLength={MAX_PROJECT_NAME_LENGTH} placeholder="예) ○○ 회사 릴스" className={inputClass} />
      </Field>

      <Field label="영상 유형" hint="이 프로젝트의 영상은 모두 이 유형의 규칙으로 편집돼요." error={errors.type}>
        <div className="grid gap-3 sm:grid-cols-3">
          {VIDEO_TYPES.map((id) => (
            <label key={id} className="cursor-pointer">
              <input
                type="radio"
                name="type"
                value={id}
                checked={type === id}
                onChange={() => setType(id)}
                className="peer sr-only"
              />
              <VideoTypeCard info={VIDEO_TYPE_INFO[id]} isSelected={type === id} />
            </label>
          ))}
        </div>
      </Field>

      <Field
        label="편집 가이드 (선택)"
        hint="길이, 말투, 훅 방식, 자막 톤, 금지 표현, 꼭 넣을 CTA 등을 자유롭게 적어 주세요. 나중에 고칠 수 있어요."
        error={errors.guidelines}
      >
        <textarea
          name="guidelines"
          rows={7}
          maxLength={MAX_GUIDELINES_LENGTH}
          placeholder={'예)\n50초 안으로, 훅은 첫 3초 안에 결과부터 보여 주기\n말투는 반말, 과장 표현 금지\n마지막에 "프로필 링크 확인" CTA'}
          className={inputClass}
        />
      </Field>

      {state.message && <p className="text-sm text-red-600">{state.message}</p>}

      <Button type="submit" disabled={isPending} className="w-full sm:w-auto sm:self-start">
        {isPending ? '만드는 중…' : '프로젝트 만들기'}
      </Button>
    </form>
  );
}
