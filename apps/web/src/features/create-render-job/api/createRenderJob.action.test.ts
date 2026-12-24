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
    form.set('cta', '구매 링크는 프로필에');
    form.append('clips', await file('talk-landscape.mp4'));
    form.append('clips', await file('demo-portrait.mp4'));

    const redirected = await createRenderJobAction({}, form).catch((e: Error) => e.message);
    expect(redirected).toMatch(/^REDIRECT:\/jobs\/[0-9a-f-]{36}$/);
    const id = String(redirected).split('/').pop()!;

    let job = await getRenderJob(id);
    expect(job?.clipNames).toEqual(['talk-landscape.mp4', 'demo-portrait.mp4']);
    for (let i = 0; i < 120 && job?.status !== 'done' && job?.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      job = await getRenderJob(id);
    }
    expect(job?.error).toBeUndefined();
    expect(job?.status).toBe('done');
    expect(job?.planSource).toBeDefined();
    expect(existsSync(outputFile(id))).toBe(true);
  });
});
