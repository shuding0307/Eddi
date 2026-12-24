# 프론트엔드 컨벤션 (apps/web)

Next.js 16 (App Router) + React 19 + Tailwind 4 + FSD. COLLAPIA 의 컨벤션을 참고해 Eddi 에 맞게 줄였다. 이 저장소의 브랜치·커밋 규칙은 루트 `CLAUDE.md` 를 따른다.

## 레이어 (위에서 아래로만 import)

`app → pages → widgets → features → entities → shared`

| 레이어 | 넣는 것 |
|---|---|
| `src/app` | 전역 스타일, 앱 초기화 |
| `src/pages` | 화면 조립. 루트 `app/**/page.tsx` 는 이걸 export 만 한다 |
| `src/widgets` | 여러 feature·entity 를 묶은 블록 (`render-job-panel`) |
| `src/features` | 사용자 행동 하나 (`create-render-job`, `track-render-job`) |
| `src/entities` | 도메인 모델, 표시 컴포넌트, 조회·저장 (`render-job`, `video-type`) |
| `src/shared` | 도메인을 모르는 UI·유틸·설정 |

슬라이스 안 segment: `ui/` `model/` `api/` + `index.ts`(public API).

- Next.js 라우팅은 루트 `app/`. 루트 `pages/` 는 `src/pages` 를 Pages Router 로 오해하지 않게 하는 빈 폴더라서 파일을 넣지 않는다.
- 서버 전용 코드(파일 시스템, 자식 프로세스)는 `server.ts` 진입점(`import 'server-only'`)으로만 내보낸다. 클라이언트 번들이 가져오지 못한다.
- 서비스 함수(`*.service.ts`)는 `next/*` 를 import 하지 않는다. Supabase·큐로 교체할 때 이 층만 바꾼다.

## Import 규칙 (ESLint `no-restricted-imports` 로 검사: `npm run lint -w @eddi/web`)

1. 위 레이어를 import 하지 않는다.
2. 같은 레이어의 다른 슬라이스를 import 하지 않는다. 슬라이스 안에서는 상대경로. entities 끼리 타입이 필요하면 `@x` (`entities/video-type/@x/render-job.ts`).
3. 슬라이스 밖에서는 `index.ts` 로만 (`@/entities/render-job`). 예외는 `server`, `@x`.
4. alias `@/` = `src/`.

## 코드

- TypeScript strict, `any` 금지. 외부 입력(폼, 요청)은 zod 로 파싱.
- 컴포넌트는 함수 선언 + `interface Props`. `React.FC` 안 씀. boolean prop 은 `is/has`, 이벤트 prop 은 `on…`, 내부 핸들러는 `handle…`.
- 기본은 Server Component. `'use client'` 는 입력·폴링이 필요한 말단만.
- 파일명: 컴포넌트 `PascalCase.tsx`, 훅 `useXxx.ts`, 서버 액션 `xxx.action.ts`, 조회 `xxx.query.ts`, 서비스 `xxx.service.ts`. 폴더는 kebab-case.
- Prettier: 세미콜론, 작은따옴표, 2칸, 100자. 폰트는 Pretendard. 색은 테마 토큰(`ink`, `paper`, `accent`).
- 사용자 문구는 한국어 하드코딩. 다국어(next-intl)는 필요해질 때 도입한다.

## 아직 Supabase 가 없는 부분

작업 상태·업로드·산출물은 `.work/web/jobs/<id>/` (환경변수 `EDDI_DATA_DIR`) 에 저장하고, 편집은 `packages/core` CLI 를 자식 프로세스로 돌린다 (`entities/render-job/api`). 인증·DB·Storage·컨테이너 워커·큐가 붙으면 이 두 파일(`jobStore.service.ts`, `runRenderJob.service.ts`)을 교체한다.

## 실행

```bash
npm run dev -w @eddi/web      # http://localhost:3000, 루트 .env 의 GEMINI_API_KEY 사용
npm test -w @eddi/web         # 서버 액션 → 편집 → mp4 통합 테스트 포함 (macOS 픽스처 필요)
```

Node 22.12 이상을 권장한다. 22.11 에서는 Tailwind 가 필요로 하는 `require(esm)` 때문에 스크립트가 `NODE_OPTIONS=--experimental-require-module` 을 붙인다.
