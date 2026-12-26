# Eddi

크리에이터의 원본 클립을 올리면 무음·군더더기를 자르고 자막과 템플릿을 입혀 9:16 숏폼(15~60초)으로 뽑아 주는 유료 도구. 기획 전문은 `docs/plan.md`.

## 세션 시작 시

- 작업 전에 `docs/plan.md` 를 먼저 읽는다. 확정 사항(2절)과 열린 결정(12절)을 구분해서 다룬다.
- 열린 결정에 해당하는 내용(COLLAPIA 연계 방식, 가격 구조, 저장소 이름 등)은 임의로 확정하지 말고 사용자에게 묻는다.

## 스택 (plan.md 7절 기준, 제안 단계)

- 웹앱: Next.js + Supabase (인증, DB, Storage)
- 영상 처리: FFmpeg, STT(Whisper 또는 클라우드), 얼굴 검출(MediaPipe 등). 자막·카드는 `@napi-rs/canvas` PNG + FFmpeg overlay (서체는 `packages/core/assets/fonts` 의 OFL 번들, 새 서체는 라이선스 확인 후 추가) (Remotion은 라이선스 때문에 보류, 이 맥의 FFmpeg는 libass 없음)
- 렌더 워커: 서버리스 함수가 아닌 별도 컨테이너 워커 + 작업 큐. 상태는 `render_jobs` 테이블
- 프론트엔드는 `apps/web` (Next.js 16 + Tailwind 4, FSD 구조). 레이어·import 규칙은 `docs/frontend-conventions.md`, `npm run lint` 로 검사 (루트에서 `npm run dev` 로 웹앱 실행). Supabase 는 아직 없고 로컬 파일 저장소 + core CLI 자식 프로세스로 동작
- 코어 파이프라인은 `packages/core` (`npm test`, `npm run eddi -w @eddi/core -- run ...`). 진행 상황은 `docs/dev-plan.md` 체크리스트.
- AI 호출은 `GEMINI_API_KEY` 가 있으면 Gemini(`packages/core/src/gemini/`, 기본 `gemini-3.8-flash`), 없고 `ANTHROPIC_API_KEY` 가 있으면 Claude(`src/claude/`, 기본 `claude-opus-5-5`), 둘 다 없으면 mock. 모델은 `EDDI_MODEL`. STT 는 로컬 whisper.cpp 모델(`~/.cache/eddi/models/ggml-small.bin`, `EDDI_WHISPER_MODEL`)이 있으면 사용, 없으면 mock.
- 테스트 영상은 `packages/core/scripts/make-fixtures.ts` 가 lavfi + `say` 로 생성한다 (macOS 전용, 다른 OS에서는 해당 테스트를 건너뜀).

## 설계 원칙

- 편집 결과는 영상이 아니라 JSON(컷 구간, 자막 텍스트·타이밍, 템플릿 ID, 색, 로고)으로 먼저 만들고, 렌더러는 그 JSON만 읽어 영상을 만든다. 분석 단계와 렌더 단계를 섞지 않는다.
- 입력은 영상 유형(사용자 선택, 필수) + 클립 여러 개 + 영상 설명. LLM 편집 계획은 선택한 유형의 규칙 안에서만 동작하고, 출력은 스키마로 검증한 편집 JSON이다. 실패 시 기본 규칙으로 되돌린다.
- STT·LLM·이미지 이해는 인터페이스 뒤에 두어 제공자를 교체할 수 있게 하고, 키가 없을 때는 mock 구현으로 돌아가게 한다.
- 개발 순서는 토킹헤드 → 반응형 → 제품 시연.
- MVP 범위는 plan.md 5절 표를 넘기지 않는다. 타임라인 편집, 훅 추천 정교화는 V2 이후 (MVP는 AI 편집 계획의 1차 지원까지).
- COLLAPIA 저장소와 분리된 프로젝트다. COLLAPIA 코드나 `docs/spec/` 을 이 저장소에서 수정하지 않는다.

## 브랜치·커밋

- 기본 브랜치는 `main`. main 에 직접 커밋하지 않는다.
- 브랜치와 PR 은 큰 작업 단위로 나눈다. 로드맵 단계나 큰 기능 하나(예: 검증 스크립트, 업로드·렌더 큐, 토킹헤드 프리셋)가 브랜치 하나, PR 하나다. 작은 수정마다 브랜치·PR 을 만들지 않고, 같은 단위 안의 변경은 한 브랜치에 커밋으로 쌓는다.
- 브랜치 이름은 `feat/<작업 단위>`, `docs/<주제>`, `fix/<주제>` 형식.
- 커밋 메시지는 `type: 한국어 요약` 형식 (예: `docs: UGC 영상 편집 자동화 도구 기획 초안`).
- PR 은 작업 단위가 끝났을 때 올리고, 본문에 범위와 확인한 내용을 적는다. 푸시는 사용자 확인 후에 한다.

## 문서 위치

- `docs/plan.md`: 기획 (현재 유일한 문서). 결정이 바뀌면 12절 표와 해당 절을 함께 고친다.
- 기능 명세가 생기면 `docs/spec/`, 결정 기록은 `docs/decisions/` 에 둔다.

## 데이터·샘플

- 검증용 샘플 영상은 저장소에 넣지 않는다. 프로젝트 밖 `~/Desktop/ugc-samples/` 에 보관한다.
- 영상 파일(mp4, mov 등)과 `.env*` 는 커밋하지 않는다. 코드가 생기면 `.gitignore` 부터 만든다.
- 본인 영상이거나 제공 동의를 받은 영상만 사용한다.
