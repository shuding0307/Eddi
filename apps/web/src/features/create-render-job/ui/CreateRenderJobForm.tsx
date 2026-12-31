'use client';

import { startTransition, useActionState, useState } from 'react';
import type { FormEvent } from 'react';

import { VIDEO_TYPES, VIDEO_TYPE_INFO, VideoTypeCard } from '@/entities/video-type';
import type { VideoType } from '@/entities/video-type';
import {
  CAPTION_FONTS,
  CAPTION_FONT_LABEL,
  CAPTION_POSITIONS,
  CAPTION_POSITION_LABEL,
  DEFAULT_CAPTION_FONT,
  DEFAULT_CAPTION_POSITION,
  DEFAULT_DURATION_SEC,
  DURATION_OPTIONS,
  MAX_DESCRIPTION_LENGTH,
  MAX_HOOK_LENGTH,
  MAX_REFERENCES,
  MAX_REFERENCE_MB,
} from '@/shared/config';
import { Button, Field } from '@/shared/ui';

import { createRenderJobAction, type CreateRenderJobState } from '../api/createRenderJob.action';

import { ClipPicker } from './ClipPicker';

/** 프로젝트 안에서 만들 때 넘긴다. 영상 유형과 길이 기본값은 프로젝트를 따른다. */
interface ProjectDefaults {
  id: string;
  type: VideoType;
  maxDuration?: number;
}

interface Props {
  project?: ProjectDefaults;
}

const INITIAL: CreateRenderJobState = {};
const inputClass =
  'w-full rounded-lg border border-ink/20 bg-white px-3 py-2.5 text-sm outline-none focus:border-ink';

export function CreateRenderJobForm({ project }: Props) {
  const [state, formAction, isPending] = useActionState(createRenderJobAction, INITIAL);
  const [type, setType] = useState<VideoType | undefined>(project?.type);
  const defaultDuration =
    project?.maxDuration && (DURATION_OPTIONS as readonly number[]).includes(project.maxDuration)
      ? project.maxDuration
      : DEFAULT_DURATION_SEC;
  const errors = state.fieldErrors ?? {};

  // 서버 액션 `action=` 은 제출 뒤 폼을 비운다. 검증 오류 때 입력(특히 클립)이 사라지지 않게 직접 제출한다.
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-8">
      {project && <input type="hidden" name="projectId" value={project.id} />}
      {project ? (
        <input type="hidden" name="type" value={project.type} />
      ) : (
      <Field label="1. 영상 유형" error={errors.type}>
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
      )}

      <Field
        label="2. 클립 올리기"
        hint="올린 순서가 기본 편집 순서예요. 최대 10개."
        error={errors.clips}
      >
        <ClipPicker
          name="clips"
          hint={type ? VIDEO_TYPE_INFO[type].clipHint : '영상 유형을 먼저 고르면 안내가 나와요.'}
          hasError={Boolean(errors.clips)}
        />
      </Field>

      <Field
        label="3. 어떤 영상인가요?"
        hint="제품명, 강조할 내용을 적어 주세요. 음성 인식과 편집에 쓰여요."
        error={errors.description}
      >
        <textarea
          name="description"
          rows={4}
          maxLength={MAX_DESCRIPTION_LENGTH}
          placeholder="예) 신제품 보조배터리 리뷰. 크기가 작고 충전이 빠르다는 점을 강조. 구매 링크는 프로필에 있음"
          className={inputClass}
        />
      </Field>

      <Field
        label="대본 (선택)"
        hint="말하는 영상이라면 대본을 붙여 넣어 주세요. 영상 속 말과 맞춰 보고 대본 순서·문장대로 편집하고, 대본에 없는 말과 NG 는 빼요. 길이 제한은 없어요."
      >
        <textarea
          name="script"
          rows={6}
          placeholder={'안녕하세요 오늘은 보조배터리를 소개할게요.\n크기가 정말 작고 가벼워요.\n충전 속도도 아주 빠릅니다.'}
          className={inputClass}
        />
      </Field>

      <Field label="4. 영상 길이" hint="이 길이 안에서 편집해요. 재료가 부족하면 더 짧게 나올 수 있어요." error={errors.durationSec}>
        <div className="flex flex-wrap gap-2">
          {DURATION_OPTIONS.map((sec) => (
            <label key={sec} className="cursor-pointer">
              <input
                type="radio"
                name="durationSec"
                value={sec}
                defaultChecked={sec === defaultDuration}
                className="peer sr-only"
              />
              <span className="inline-flex h-10 min-w-16 items-center justify-center rounded-lg border border-ink/20 bg-white px-4 text-sm font-semibold peer-checked:border-ink peer-checked:bg-ink peer-checked:text-paper">
                {sec}초
              </span>
            </label>
          ))}
        </div>
      </Field>

      <Field label="5. 자막 서체" hint="영상이 끝난 뒤에도 바꿀 수 있어요.">
        <div className="flex flex-wrap gap-2">
          {CAPTION_FONTS.map((font) => (
            <label key={font} className="cursor-pointer">
              <input
                type="radio"
                name="captionFont"
                value={font}
                defaultChecked={font === DEFAULT_CAPTION_FONT}
                className="peer sr-only"
              />
              <span className="inline-flex h-10 min-w-16 items-center justify-center rounded-lg border border-ink/20 bg-white px-4 text-sm font-semibold peer-checked:border-ink peer-checked:bg-ink peer-checked:text-paper">
                {CAPTION_FONT_LABEL[font]}
              </span>
            </label>
          ))}
        </div>
      </Field>

      <Field label="6. 자막 위치" hint="영상이 끝난 뒤에도 바꿀 수 있어요.">
        <div className="flex flex-wrap gap-2">
          {CAPTION_POSITIONS.map((position) => (
            <label key={position} className="cursor-pointer">
              <input
                type="radio"
                name="captionPosition"
                value={position}
                defaultChecked={position === DEFAULT_CAPTION_POSITION}
                className="peer sr-only"
              />
              <span className="inline-flex h-10 min-w-16 items-center justify-center rounded-lg border border-ink/20 bg-white px-4 text-sm font-semibold peer-checked:border-ink peer-checked:bg-ink peer-checked:text-paper">
                {CAPTION_POSITION_LABEL[position]}
              </span>
            </label>
          ))}
        </div>
      </Field>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-semibold">편집 옵션</legend>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="autoRotate" defaultChecked className="mt-0.5 size-4 accent-ink" />
          <span>
            옆으로 누운 가로 영상은 세로로 세우기
            <span className="block text-xs text-ink/60">
              휴대폰을 옆으로 들고 찍어 화면이 누워 있으면 AI 가 확인해서 돌려 줘요.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="autoProceed" className="mt-0.5 size-4 accent-ink" />
          <span>
            확인 없이 끝까지 자동으로 진행
            <span className="block text-xs text-ink/60">
              끄면 컷 편집 → 자막 순서로 단계마다 멈춰서 확인하고 고칠 수 있어요. 켜면 완성본까지 한 번에 만들어요.
            </span>
          </span>
        </label>
        {(type === 'product-demo' || type === 'reaction') && (
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="speedUp" defaultChecked className="mt-0.5 size-4 accent-ink" />
            <span>
              말 없는 시연 장면은 배속으로 빠르게
              <span className="block text-xs text-ink/60">
                조립·사용 과정처럼 말이 없는 긴 장면은 클립 전체에서 골고루 뽑아 빠르게 보여 줘요.
              </span>
            </span>
          </label>
        )}
      </fieldset>

      <Field
        label="후킹 문구 (선택)"
        hint="영상 첫 장면 위에 크게 띄워요. 비워 두면 AI 가 영상 내용으로 만들어요."
      >
        <input name="hookText" maxLength={MAX_HOOK_LENGTH} placeholder="예) 이거 모르면 손해" className={inputClass} />
      </Field>

      <Field
        label="참고 이미지 (선택)"
        hint={`원하는 결과의 모습을 보여 주는 이미지(예: 비슷한 영상의 캡처)를 올리면 AI 가 장면 구성과 자막 스타일을 참고해요. 최대 ${MAX_REFERENCES}장, 장당 ${MAX_REFERENCE_MB}MB.`}
        error={errors.references}
      >
        <input
          type="file"
          name="references"
          accept="image/*"
          multiple
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-ink file:px-4 file:py-2 file:text-sm file:font-semibold file:text-paper"
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="제품명 카드 (선택)" hint="영상 처음 3초에 표시돼요.">
          <input name="productName" maxLength={60} className={inputClass} />
        </Field>
        <Field label="행동 유도 문구 (선택)" hint="영상 마지막 3초에 표시돼요.">
          <input name="cta" maxLength={60} className={inputClass} />
        </Field>
      </div>

      {state.message && <p className="text-sm text-red-600">{state.message}</p>}

      <Button type="submit" disabled={isPending} className="w-full sm:w-auto sm:self-start">
        {isPending ? '올리는 중…' : '편집 시작'}
      </Button>
    </form>
  );
}
