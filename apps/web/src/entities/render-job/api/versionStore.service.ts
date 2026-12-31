import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';

import type { RenderJob } from '../model/types';
import { baseFile, outputFile, planFile, versionPlan, versionVideo, versionsDir } from './paths';

/** 지금 영상과 편집 계획을 `vN` 으로 남긴다. */
export async function saveVersionFiles(id: string, n: number): Promise<void> {
  await mkdir(versionsDir(id), { recursive: true });
  await copyFile(outputFile(id), versionVideo(id, n));
  await copyFile(planFile(id), versionPlan(id, n));
}

/**
 * `vN` 을 지금 영상과 계획으로 되돌린다. 컷 편집본은 다른 계획으로 만든 것일 수 있어 지운다(다음 렌더가 다시 만든다).
 * 되돌린 계획의 자막 위치·서체를 돌려준다(작업의 값이 렌더 때 계획을 덮으므로 같이 맞춰야 한다).
 */
export async function restoreVersionFiles(
  id: string,
  n: number,
): Promise<Partial<Pick<RenderJob, 'captionPosition' | 'captionFont'>>> {
  await copyFile(versionVideo(id, n), outputFile(id));
  await copyFile(versionPlan(id, n), planFile(id));
  await rm(baseFile(id), { force: true });
  const { template } = JSON.parse(await readFile(planFile(id), 'utf8')) as {
    template: Partial<Pick<RenderJob, 'captionPosition' | 'captionFont'>>;
  };
  return {
    captionPosition: template.captionPosition ?? 'bottom',
    captionFont: template.captionFont ?? 'pretendard',
  };
}
