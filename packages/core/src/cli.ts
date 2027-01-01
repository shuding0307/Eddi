#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { composeVideo } from "./compose.js";
import { MAX_HOOK_CHARS } from "./claude/planner.js";
import {
  type CaptionEdit,
  applyCaptionEdits,
  applyCuts,
  applyReview,
  cutStage,
  planStage,
  readPlan,
  renderStage,
  reviseStage,
  runPipeline,
  stagePaths,
} from "./pipeline.js";
import { loadDotEnv } from "./env.js";
import { addReference, createProject, loadProject, projectDefaults, removeReference, toPlannerGuide } from "./project.js";
import { createProviders } from "./providers-select.js";
import { ReviseNotes } from "./revise.js";
import { CaptionFont, CaptionPosition, EditPlan, MAX_DURATION_SEC, SubtitleStyle, VideoType } from "./schema.js";

loadDotEnv();

const USAGE = `사용법:
  eddi run    --type <talking-head|reaction|product-demo> --desc "<영상 설명>" -o <out.mp4> <클립...>
  eddi plan   (run 과 같은 옵션) 분석과 컷 편집 계획까지만 하고 멈춘다. <out>.plan.json, <out>.review.json 을 쓴다
  eddi project init <폴더> --name <이름> --type <유형> [--guide "<가이드라인>" | --guide-file <파일>]
  eddi project add-reference <폴더> <레퍼런스 영상> [--name <이름>]   영상을 분석해 프로젝트에 더한다
  eddi project remove-reference <폴더> <id>
  eddi project show <폴더>
  eddi review --choices '{"g1":0}' -o <out.mp4>   반복 테이크 선택을 계획에 반영한다
  eddi cut -o <out.mp4>                              저장된 계획대로 자막 없는 컷 편집본(<out>.base.mp4)만 만든다 (컷 확인용)
  eddi cuts --order '[0,2,1]' -o <out.mp4>           컷 확인 결과를 계획에 반영한다 (남길 구간 번호를 영상 순서대로, 빠진 번호는 지움)
  eddi captions --edits '[{"index":0,"text":".."},{"index":3,"remove":true}]' -o <out.mp4>   자막 확인 결과를 계획에 반영한다
  eddi revise -o <out.mp4> --notes '[{"time":3,"text":"자막 키워 줘","circle":{"x":0.5,"y":0.77,"r":0.1}}]'   완성 영상에 표시한 수정 요청을 계획에 반영한다
  eddi render -o <out.mp4> [--reuse-base] [--style ..] [--caption-position ..] [--font ..]   저장된 계획대로 영상을 만든다 (--reuse-base: 컷 편집본이 있으면 자막 합성만)

옵션:
  --type   영상 유형 (필수)
  --desc   영상 설명 (제품명·내용. STT 힌트와 편집 계획에 쓰임)
  --product 제품명 카드 (영상 처음 3초)
  --cta    CTA 문구 카드 (영상 마지막 3초)
  --hook   첫 장면 위에 띄울 후킹 문구 (없으면 AI 가 만든다)
  --style  자막 스타일 (${SubtitleStyle.options.join(" | ")})
  --font   자막 서체 (${CaptionFont.options.join(" | ")}, 기본 pretendard)
  --script 대본 문장(줄바꿈 가능). --script-file 로 파일을 줄 수도 있다. 있으면 대본 순서·문장대로 편집한다
  --project 프로젝트 폴더. 가이드라인·레퍼런스 영상 요약·유형·길이·템플릿 기본값을 쓴다 (직접 준 옵션이 우선, --type 생략 가능)
  --reference 참고 이미지(최대 4장, 여러 번 쓸 수 있음). 원하는 결과의 모습을 AI 에게 보여 준다
  --prompt 다시 편집할 때 AI 에게 하는 추가 요청 (예: "후킹 문구는 ... 로")
  --caption-position  자막 세로 위치 (${CaptionPosition.options.join(" | ")}, 기본 bottom)
  --duration 영상 길이 상한(초, 5~${MAX_DURATION_SEC}, 기본 ${MAX_DURATION_SEC})
  --speed  배속 허용: auto | off (기본 auto). 말 없는 시연 장면은 빠르게, 길이 상한을 넘으면 말하는 구간도 최대 1.3배속으로 담는다
  --no-auto-rotate  옆으로 누운 가로 영상을 AI 로 확인해 세우는 기능 끄기
  -o       출력 파일 (기본: out.mp4)

환경 변수 (루트 .env 도 읽음):
  GEMINI_API_KEY     있으면 Gemini 로 편집 계획을 만든다 (기본 모델: gemini-3.8-flash)
  ANTHROPIC_API_KEY  Gemini 키가 없을 때 Claude 를 쓴다
  EDDI_MODEL         사용할 모델 이름
  키가 모두 없으면 규칙 기반 mock 을 쓴다`;

const fail = (message: string): number => {
  console.error(`${message}\n\n${USAGE}`);
  return 1;
};

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== "run" && command !== "plan" && command !== "review" && command !== "render" && command !== "cut" && command !== "cuts" && command !== "captions" && command !== "revise" && command !== "project") {
    console.error(USAGE);
    return command === undefined || command === "--help" ? 0 : 1;
  }

  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      type: { type: "string" },
      name: { type: "string" },
      guide: { type: "string" },
      "guide-file": { type: "string" },
      project: { type: "string" },
      desc: { type: "string", default: "" },
      product: { type: "string" },
      cta: { type: "string" },
      hook: { type: "string" },
      style: { type: "string" },
      "caption-position": { type: "string" },
      font: { type: "string" },
      prompt: { type: "string" },
      reference: { type: "string", multiple: true },
      script: { type: "string" },
      "script-file": { type: "string" },
      choices: { type: "string" },
      order: { type: "string" },
      edits: { type: "string" },
      notes: { type: "string" },
      "reuse-base": { type: "boolean", default: false },
      duration: { type: "string" },
      speed: { type: "string" },
      "no-auto-rotate": { type: "boolean", default: false },
      o: { type: "string", short: "o", default: "out.mp4" },
    },
  });

  // npm 워크스페이스 스크립트는 패키지 폴더에서 실행되므로, 사용자가 명령을 친 위치 기준으로 경로를 푼다.
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const outPath = resolve(cwd, values.o ?? "out.mp4");

  const style = values.style === undefined ? undefined : SubtitleStyle.safeParse(values.style);
  if (style && !style.success) return fail(`--style 은 ${SubtitleStyle.options.join(" | ")} 중 하나여야 합니다.`);
  const position =
    values["caption-position"] === undefined ? undefined : CaptionPosition.safeParse(values["caption-position"]);
  if (position && !position.success) {
    return fail(`--caption-position 은 ${CaptionPosition.options.join(" | ")} 중 하나여야 합니다.`);
  }
  const font = values.font === undefined ? undefined : CaptionFont.safeParse(values.font);
  if (font && !font.success) return fail(`--font 는 ${CaptionFont.options.join(" | ")} 중 하나여야 합니다.`);
  const template = {
    ...(values.product ? { productName: values.product } : {}),
    ...(values.cta ? { cta: values.cta } : {}),
    ...(values.hook?.trim() ? { hookText: values.hook.trim().slice(0, MAX_HOOK_CHARS) } : {}),
    ...(style?.success ? { subtitleStyle: style.data } : {}),
    ...(position?.success ? { captionPosition: position.data } : {}),
    ...(font?.success ? { captionFont: font.data } : {}),
  };
  const compose = (plan: EditPlan, base: string, out: string) =>
    composeVideo(plan, base, out, { workDir: outPath.replace(/\.[^.]+$/, "") + ".overlays" });

  if (command === "project") return projectCommand(positionals, values, cwd);

  if (command === "review") {
    let choices: Record<string, number>;
    try {
      choices = JSON.parse(values.choices ?? "{}") as Record<string, number>;
    } catch {
      return fail("--choices 는 JSON 이어야 합니다. 예: '{\"g1\":0}'");
    }
    await applyReview(outPath, choices);
    console.log(`계획: ${stagePaths(outPath).plan}`);
    return 0;
  }

  if (command === "cut") {
    const base = await cutStage(await readPlan(outPath), outPath, { onStep: (step) => console.log(`[${step}]`) });
    console.log(`컷 편집본: ${base}`);
    return 0;
  }

  if (command === "cuts") {
    let order: unknown;
    try {
      order = JSON.parse(values.order ?? "");
    } catch {
      return fail("--order 는 JSON 배열이어야 합니다. 예: '[0,2,1]'");
    }
    if (!Array.isArray(order) || !order.every((n) => typeof n === "number")) {
      return fail("--order 는 구간 번호(숫자)의 배열이어야 합니다.");
    }
    const plan = await applyCuts(outPath, order as number[]);
    console.log(`계획: ${stagePaths(outPath).plan} (구간 ${plan.timeline.length}개, 자막 ${plan.captions.length}개)`);
    return 0;
  }

  if (command === "captions") {
    let edits: unknown;
    try {
      edits = JSON.parse(values.edits ?? "");
    } catch {
      return fail("--edits 는 JSON 배열이어야 합니다. 예: '[{\"index\":0,\"text\":\"새 문구\"}]'");
    }
    if (!Array.isArray(edits)) return fail("--edits 는 JSON 배열이어야 합니다.");
    const plan = await applyCaptionEdits(outPath, edits as CaptionEdit[]);
    console.log(`계획: ${stagePaths(outPath).plan} (자막 ${plan.captions.length}개)`);
    return 0;
  }

  if (command === "revise") {
    let notes;
    try {
      notes = ReviseNotes.parse(JSON.parse(values.notes ?? ""));
    } catch {
      return fail("--notes 는 { time, text, circle? } 의 JSON 배열이어야 합니다.");
    }
    const providers = createProviders();
    console.log(`AI: ${providers.label} / STT: ${providers.sttLabel}`);
    const { results } = await reviseStage(outPath, notes, providers.reviser);
    for (const r of results) console.log(`${r.applied ? "반영" : "반영 안 됨"}: ${r.text} — ${r.message}`);
    if (providers.meter) {
      const t = providers.meter.total();
      console.log(`토큰: 입력 ${t.inputTokens} / 출력 ${t.outputTokens} (호출 ${t.calls}회)`);
    }
    return 0;
  }

  if (command === "render") {
    const saved = await readPlan(outPath);
    const plan = EditPlan.parse({ ...saved, template: { ...saved.template, ...template } });
    await renderStage(plan, outPath, { compose, reuseBase: values["reuse-base"], onStep: (step) => console.log(`[${step}]`) });
    console.log(`출력: ${outPath}`);
    return 0;
  }

  const project = values.project ? await loadProject(resolve(cwd, values.project)) : undefined;
  const defaults = project ? projectDefaults(project.guide) : undefined;

  const type = VideoType.safeParse(values.type ?? defaults?.type);
  if (!type.success) return fail(`--type 은 ${VideoType.options.join(" | ")} 중 하나여야 합니다.`);
  if (positionals.length === 0) return fail("클립 파일이 필요합니다.");

  const duration = values.duration === undefined ? defaults?.maxDuration : Number(values.duration);
  if (duration !== undefined && !(duration >= 5 && duration <= MAX_DURATION_SEC)) {
    return fail(`--duration 은 5~${MAX_DURATION_SEC} 사이의 초 단위 숫자여야 합니다.`);
  }
  if (values.speed !== undefined && values.speed !== "auto" && values.speed !== "off") {
    return fail("--speed 는 auto | off 중 하나여야 합니다.");
  }

  const script = values["script-file"]
    ? (await readFile(resolve(cwd, values["script-file"]), "utf8")).trim()
    : values.script?.trim();

  const providers = createProviders();
  console.log(`AI: ${providers.label} / STT: ${providers.sttLabel}`);
  if (project) console.log(`프로젝트: ${project.guide.name} (레퍼런스 ${project.guide.references.length}개)`);
  const planOpts = {
    stt: providers.stt,
    planner: providers.planner,
    describer: providers.describer,
    orientation: providers.orientation,
    ...(duration !== undefined ? { maxDuration: duration } : {}),
    ...(values.speed === "off" ? { allowSpeedUp: false } : values.speed === "auto" ? { allowSpeedUp: true } : {}),
    autoRotate: !values["no-auto-rotate"],
    type: type.data,
    description: values.desc ?? "",
    clipPaths: positionals.map((p) => resolve(cwd, p)),
    outPath,
    ...(values.prompt?.trim() ? { instructions: values.prompt.trim() } : {}),
    ...(script ? { script } : {}),
    ...(project ? { guide: toPlannerGuide(project) } : {}),
    ...(values.reference?.length ? { references: values.reference.map((p) => resolve(cwd, p)) } : {}),
    template: { ...defaults?.template, ...template },
    onStep: (step: string) => console.log(`[${step}]`),
    onInfo: (message: string) => console.log(`참고: ${message}`),
  };

  const result =
    command === "plan" ? await planStage(planOpts) : await runPipeline({ ...planOpts, compose });

  console.log(`계획: ${result.planPath} (${result.planSource})`);
  for (const err of result.planErrors) console.log(`  계획 재시도: ${err}`);
  if (providers.meter) {
    const t = providers.meter.total();
    console.log(`토큰: 입력 ${t.inputTokens} / 출력 ${t.outputTokens} (호출 ${t.calls}회)`);
  }
  if (command === "plan") console.log(`검토: ${result.review.groups.length}`);
  else console.log(`출력: ${outPath}`);
  return 0;
}

type CliValues = { name?: string; type?: string; guide?: string; "guide-file"?: string };

async function projectCommand(positionals: string[], values: CliValues, cwd: string): Promise<number> {
  const [sub, dirArg, arg] = positionals;
  if (!dirArg) return fail("프로젝트 폴더가 필요합니다.");
  const dir = resolve(cwd, dirArg);

  if (sub === "init") {
    const type = VideoType.safeParse(values.type);
    if (!type.success) return fail(`--type 은 ${VideoType.options.join(" | ")} 중 하나여야 합니다.`);
    if (!values.name?.trim()) return fail("--name 이 필요합니다.");
    const guidelines = values["guide-file"]
      ? (await readFile(resolve(cwd, values["guide-file"]), "utf8")).trim()
      : (values.guide ?? "").trim();
    await createProject(dir, { name: values.name.trim(), type: type.data, guidelines });
    console.log(`프로젝트 만듦: ${dir}`);
    return 0;
  }

  if (sub === "add-reference") {
    if (!arg) return fail("레퍼런스 영상 파일이 필요합니다.");
    const providers = createProviders();
    console.log(`AI: ${providers.label}`);
    const ref = await addReference(dir, resolve(cwd, arg), providers.referenceAnalyzer, values.name);
    console.log(`레퍼런스 ${ref.id}: ${ref.duration}초, 컷 ${ref.cuts}회 (평균 ${ref.avgCutSec}초)`);
    if (!ref.structure) console.log("참고: AI 분석 없이 측정값만 저장했어요 (GEMINI_API_KEY 가 있으면 구성·자막·말투도 분석해요)");
    return 0;
  }

  if (sub === "remove-reference") {
    if (!arg) return fail("레퍼런스 id 가 필요합니다.");
    await removeReference(dir, arg);
    return 0;
  }

  if (sub === "show") {
    const { guide } = await loadProject(dir);
    console.log(JSON.stringify({ ...guide, references: guide.references.map(({ frames: _f, ...r }) => r) }, null, 2));
    return 0;
  }
  return fail("project 하위 명령은 init | add-reference | remove-reference | show 입니다.");
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
