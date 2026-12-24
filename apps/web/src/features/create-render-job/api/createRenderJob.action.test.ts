import { existsSync, mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, describe, expect, it, vi } from 'vitest';

const FIXTURES = join(__dirname, '../../../../../../.work/fixtures');
const hasFixtures = existsSync(join(FIXTURES, 'talk-landscape.mp4'));

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

// 키·모델 없이 mock 제공자로 돌려 빠르고 비용 없이 끝까지 확인한다.
beforeAll(() => {
  process.env.EDDI_DATA_DIR = mkdtempSync(join(tmpdir(), 'eddi-web-'));
  process.env.GEMINI_API_KEY = '';
  process.env.ANTHROPIC_API_KEY = '';
  process.env.EDDI_WHISPER_MODEL = '/nonexistent';
});

async function file(name: string) {
  return new File([await readFile(join(FIXTURES, name))], name, { type: 'video/mp4' });
}

describe('createRenderJobAction', () => {
  it('검증에 실패하면 필드별 오류를 돌려주고 작업을 만들지 않는다', async () => {
    const { createRenderJobAction } = await import('./createRenderJob.action');
    const state = await createRenderJobAction({}, new FormData());
    expect(Object.keys(state.fieldErrors ?? {}).sort()).toEqual(['clips', 'description', 'type']);
  });

  it.skipIf(!hasFixtures)('클립을 올리면 작업이 생기고 편집이 끝나 mp4 가 만들어진다', async () => {
    const { createRenderJobAction } = await import('./createRenderJob.action');
    const { getRenderJob, outputFile } = await import('@/entities/render-job/server');

    const form = new FormData();
    form.set('type', 'product-demo');
    form.set('description', '보조배터리 소개');
    form.set('durationSec', '15');
    form.set('speedUp', 'on');
    form.set('autoRotate', 'on');
    form.set('cta', '구매 링크는 프로필에');
    form.append('clips', await file('talk-landscape.mp4'));
    form.append('clips', await file('demo-portrait.mp4'));

    const redirected = await createRenderJobAction({}, form).catch((e: Error) => e.message);
    expect(redirected).toMatch(/^REDIRECT:\/jobs\/[0-9a-f-]{36}$/);
    const id = String(redirected).split('/').pop()!;

    let job = await getRenderJob(id);
    expect(job).toMatchObject({
      clipNames: ['talk-landscape.mp4', 'demo-portrait.mp4'],
      durationSec: 15,
      speedUp: true,
      autoRotate: true,
    });
    for (let i = 0; i < 120 && job?.status !== 'done' && job?.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      job = await getRenderJob(id);
    }
    expect(job?.error).toBeUndefined();
    expect(job?.status).toBe('done');
    expect(job?.planSource).toBeDefined();
    expect(existsSync(outputFile(id))).toBe(true);

    // 다시 편집: 같은 설정·클립으로 새 작업이 만들어지고 원본은 그대로 남는다.
    const { retryRenderJobAction } = await import('@/features/retry-render-job/api/retryRenderJob.action');
    const retried = await retryRenderJobAction(id).catch((e: Error) => e.message);
    expect(retried).toMatch(/^REDIRECT:\/jobs\/[0-9a-f-]{36}$/);
    const newId = String(retried).split('/').pop()!;
    expect(newId).not.toBe(id);

    let again = await getRenderJob(newId);
    expect(again).toMatchObject({ retryOf: id, durationSec: 15, speedUp: true, clipNames: job?.clipNames });
    for (let i = 0; i < 120 && again?.status !== 'done' && again?.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      again = await getRenderJob(newId);
    }
    expect(again?.status).toBe('done');
    expect((await getRenderJob(id))?.status).toBe('done');
  });

  it('끝나지 않은 작업은 다시 편집하지 않고 그 작업 화면으로 돌려보낸다', async () => {
    const { createJob } = await import('@/entities/render-job/server');
    const { retryRenderJobAction } = await import('@/features/retry-render-job/api/retryRenderJob.action');
    const running = await createJob({
      type: 'talking-head',
      description: 'x',
      clipNames: ['a.mp4'],
      durationSec: 30,
      speedUp: false,
      autoRotate: true,
    });
    const to = await retryRenderJobAction(running.id).catch((e: Error) => e.message);
    expect(to).toBe(`REDIRECT:/jobs/${running.id}`);
  });
});
