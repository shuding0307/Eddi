'use server';

import { redirect } from 'next/navigation';

import {
  copyClips,
  copyReferences,
  createJob,
  getRenderJob,
  saveReferences,
  saveScript,
  startRenderJob,
  updateJob,
} from '@/entities/render-job/server';
import { MAX_HOOK_LENGTH, MAX_REFERENCES, MAX_REFERENCE_MB } from '@/shared/config';

/**
 * AI 요청은 글자 수 제한을 두지 않는다. 다만 명령줄 인자로 넘기고 모델 비용도 그대로 드니, 사람이 쓸 수 없는 크기(붙여넣기 사고 등)만 막는 안전선을 둔다.
 */
const PROMPT_SAFETY_CAP = 20_000;

/**
 * 끝났거나 실패·취소된 작업을 같은 클립·설정으로 새 작업으로 다시 편집한다.
 * 폼의 `prompt` 는 AI 에게 하는 추가 요청(예: "후킹 문구는 ... 로")이고, 비우면 이전 요청을 그대로 이어간다.
 * 원본 작업은 그대로 두어 결과를 비교할 수 있다.
 */
export async function retryRenderJobAction(jobId: string, form: FormData): Promise<void> {
  const source = await getRenderJob(jobId);
  if (!source || (source.status !== 'done' && source.status !== 'failed' && source.status !== 'canceled')) {
    redirect(`/jobs/${jobId}`);
  }

  const text = (key: string, max: number) => {
    const v = form.get(key);
    return (typeof v === 'string' ? v.trim() : '').slice(0, max);
  };
  const typedScript = form.get('script');
  // 대본 칸은 현재 값이 채워진 채 오므로, 비우면 대본 없이 편집한다.
  const script = typeof typedScript === 'string' ? typedScript.trim() : '';
  const typed = form.get('prompt');
  const prompt = (typeof typed === 'string' ? typed.trim() : '').slice(0, PROMPT_SAFETY_CAP);

  // 새 이미지를 올렸으면 그것으로 바꾸고, 올리지 않았으면 이전 참고 이미지를 이어 쓴다.
  const uploaded = form
    .getAll('references')
    .filter((f): f is File => f instanceof File && f.size > 0 && f.type.startsWith('image/') && f.size <= MAX_REFERENCE_MB * 1024 * 1024)
    .slice(0, MAX_REFERENCES);

  const job = await createJob({
    projectId: source.projectId,
    type: source.type,
    description: source.description,
    productName: source.productName,
    cta: source.cta,
    // 후킹 문구 칸은 현재 값이 채워진 채 오므로, 비우면 AI 가 다시 만든다.
    hookText: text('hookText', MAX_HOOK_LENGTH) || undefined,
    clipNames: source.clipNames,
    referenceNames: uploaded.length > 0 ? uploaded.map((f) => f.name) : source.referenceNames,
    durationSec: source.durationSec,
    speedUp: source.speedUp,
    autoRotate: source.autoRotate,
    autoProceed: source.autoProceed,
    captionPosition: source.captionPosition,
    captionFont: source.captionFont,
    script: script || undefined,
    prompt: prompt || source.prompt,
    retryOf: source.id,
  });

  try {
    if (script) await saveScript(job.id, script);
    const clipPaths = await copyClips(source.id, job.id);
    const referencePaths =
      uploaded.length > 0 ? await saveReferences(job.id, uploaded) : await copyReferences(source.id, job.id);
    startRenderJob(job, clipPaths, referencePaths);
  } catch (err) {
    await updateJob(job.id, { status: 'failed', error: err instanceof Error ? err.message : String(err) });
  }
  redirect(`/jobs/${job.id}`);
}
