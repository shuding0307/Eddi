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
    const { getRenderJob, jobDir: jobDirOf, outputFile } = await import('@/entities/render-job/server');

    const form = new FormData();
    form.set('type', 'product-demo');
    form.set('description', '보조배터리 소개');
    form.set('durationSec', '15');
    form.set('speedUp', 'on');
    form.set('autoRotate', 'on');
    form.set('captionPosition', 'top');
    form.set('captionFont', 'jua');
    form.set('cta', '구매 링크는 프로필에');
    form.set('hookText', '충전 끝판왕');
    form.set('script', '안녕하세요 오늘은 보조배터리를 소개할게요.\n크기가 정말 작고 가벼워요.');
    form.append('clips', await file('talk-landscape.mp4'));
    form.append('clips', await file('demo-portrait.mp4'));
    form.append('references', new File([await readFile(join(FIXTURES, 'ref.png'))], '레퍼런스.png', { type: 'image/png' }));

    const redirected = await createRenderJobAction({}, form).catch((e: Error) => e.message);
    expect(redirected).toMatch(/^REDIRECT:\/jobs\/[0-9a-f-]{36}$/);
    const id = String(redirected).split('/').pop()!;

    let job = await getRenderJob(id);
    expect(job).toMatchObject({
      clipNames: ['talk-landscape.mp4', 'demo-portrait.mp4'],
      durationSec: 15,
      speedUp: true,
      autoRotate: true,
      captionPosition: 'top',
      captionFont: 'jua',
      hookText: '충전 끝판왕',
      referenceNames: ['레퍼런스.png'],
      script: '안녕하세요 오늘은 보조배터리를 소개할게요.\n크기가 정말 작고 가벼워요.',
    });
    expect(existsSync(join(jobDirOf(id), 'references', '01.png'))).toBe(true);
    expect(await readFile(join(jobDirOf(id), 'script.txt'), 'utf8')).toContain('크기가 정말 작고');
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
    const retryForm = new FormData();
    retryForm.set('hookText', '이거 모르면 손해');
    retryForm.set('script', '새 대본 첫 줄입니다.\n둘째 줄입니다.');
    // 글자 수 제한이 없어야 하므로 예전 상한(500자)을 훌쩍 넘는 긴 요청도 그대로 저장된다.
    const longPrompt = `마지막 장면은 빼고 배터리 용량을 강조해 줘. ${'자세한 설명 '.repeat(500)}`;
    retryForm.set('prompt', longPrompt);
    const retried = await retryRenderJobAction(id, retryForm).catch((e: Error) => e.message);
    expect(retried).toMatch(/^REDIRECT:\/jobs\/[0-9a-f-]{36}$/);
    const newId = String(retried).split('/').pop()!;
    expect(newId).not.toBe(id);

    let again = await getRenderJob(newId);
    expect(again).toMatchObject({
      retryOf: id,
      durationSec: 15,
      speedUp: true,
      clipNames: job?.clipNames,
      prompt: longPrompt.trim(),
      hookText: '이거 모르면 손해',
      script: '새 대본 첫 줄입니다.\n둘째 줄입니다.',
      referenceNames: ['레퍼런스.png'], // 새로 올리지 않아서 이전 참고 이미지를 이어 쓴다
    });
    expect(existsSync(join(jobDirOf(newId), 'references', '01.png'))).toBe(true);
    for (let i = 0; i < 120 && again?.status !== 'done' && again?.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      again = await getRenderJob(newId);
    }
    expect(again).toMatchObject({ status: 'done', captionPosition: 'top', captionFont: 'jua' });
    expect((await getRenderJob(id))?.status).toBe('done');

    // 자막 위치 바꾸기: 저장된 계획으로 렌더만 다시 해서 같은 작업이 다시 done 이 된다.
    const { editCaptionAction } = await import('@/features/edit-caption/api/editCaption.action');
    expect(await editCaptionAction(id, { position: 'middle', font: 'black-han-sans' })).toEqual({ ok: true });
    let moved = await getRenderJob(id);
    expect(moved).toMatchObject({ captionPosition: 'middle', captionFont: 'black-han-sans', status: 'running' });
    for (let i = 0; i < 120 && moved?.status !== 'done' && moved?.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      moved = await getRenderJob(id);
    }
    expect(moved).toMatchObject({ status: 'done', captionPosition: 'middle' });

    // 반복 테이크 검토: 검토 대기 상태에서 고른 테이크를 반영하면 렌더가 이어진다.
    const { jobDir, updateJob } = await import('@/entities/render-job/server');
    const { confirmReviewAction } = await import('@/features/confirm-review/api/confirmReview.action');
    const { writeFile } = await import('node:fs/promises');
    const group = {
      id: 'g1',
      picked: 1,
      candidates: [
        { clipId: 'clip1', start: 0, end: 1, text: '안녕하세요' },
        { clipId: 'clip1', start: 1, end: 2, text: '안녕하세요' },
      ],
    };
    await writeFile(join(jobDir(id), 'out.review.json'), JSON.stringify({ groups: [group], choices: { g1: 1 } }));
    expect((await confirmReviewAction(id, { g1: 1 })).ok).toBe(false); // 아직 review 상태가 아님

    await updateJob(id, { status: 'review', reviewCount: 1 });
    expect((await confirmReviewAction(id, { g1: 7 })).ok).toBe(false); // 없는 후보
    expect((await confirmReviewAction(id, {})).ok).toBe(false); // 고르지 않은 묶음
    expect(await confirmReviewAction(id, { g1: 1 })).toEqual({ ok: true });

    let reviewed = await getRenderJob(id);
    for (let i = 0; i < 120 && reviewed?.status !== 'done' && reviewed?.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      reviewed = await getRenderJob(id);
    }
    expect(reviewed?.error).toBeUndefined();
    expect(reviewed?.status).toBe('done');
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
      captionPosition: 'bottom',
      captionFont: 'pretendard',
    });
    const to = await retryRenderJobAction(running.id, new FormData()).catch((e: Error) => e.message);
    expect(to).toBe(`REDIRECT:/jobs/${running.id}`);
  });

  it.skipIf(!hasFixtures)('편집 중인 작업을 취소하면 canceled 가 되고 프로세스가 끝나며 끝난 작업은 취소할 수 없다', async () => {
    const { createRenderJobAction } = await import('./createRenderJob.action');
    const { getRenderJob, outputFile } = await import('@/entities/render-job/server');
    const { cancelRenderJobAction } = await import('@/features/cancel-render-job/api/cancelRenderJob.action');

    const form = new FormData();
    form.set('type', 'talking-head');
    form.set('description', '취소 테스트');
    form.set('durationSec', '30');
    form.set('autoRotate', 'on');
    form.append('clips', await file('talk-landscape.mp4'));
    const redirected = await createRenderJobAction({}, form).catch((e: Error) => e.message);
    const id = String(redirected).split('/').pop()!;

    expect(await cancelRenderJobAction(id)).toEqual({ ok: true });
    expect((await getRenderJob(id))?.status).toBe('canceled');
    expect((await cancelRenderJobAction(id)).ok).toBe(false); // 이미 취소됨

    // 프로세스가 끝난 뒤에도 상태가 canceled 로 남고 결과 파일도 만들어지지 않는다.
    await new Promise((r) => setTimeout(r, 6000));
    const after = await getRenderJob(id);
    expect(after?.status).toBe('canceled');
    expect(after?.error).toBeUndefined();
    const { execFileSync } = await import('node:child_process');
    expect(execFileSync('ps', ['-A', '-o', 'command=']).toString()).not.toContain(id);
    expect(existsSync(outputFile(id))).toBe(false);

    // 취소된 작업은 같은 설정으로 다시 편집할 수 있다.
    const { retryRenderJobAction } = await import('@/features/retry-render-job/api/retryRenderJob.action');
    const retried = await retryRenderJobAction(id, new FormData()).catch((e: Error) => e.message);
    expect(retried).toMatch(/^REDIRECT:\/jobs\/[0-9a-f-]{36}$/);
    expect(String(retried)).not.toContain(id);
  }, 60_000);
});
