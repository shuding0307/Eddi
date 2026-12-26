#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { composeVideo } from "./compose.js";
import { MAX_HOOK_CHARS } from "./claude/planner.js";
import { applyReview, planStage, readPlan, renderStage, runPipeline, stagePaths } from "./pipeline.js";
import { loadDotEnv } from "./env.js";
import { createProviders } from "./providers-select.js";
import { CaptionFont, CaptionPosition, EditPlan, MAX_DURATION_SEC, SubtitleStyle, VideoType } from "./schema.js";

loadDotEnv();

const USAGE = `사용법:
  eddi run    --type <talking-head|reaction|product-demo> --desc "<영상 설명>" -o <out.mp4> <클립...>
  eddi plan   (run 과 같은 옵션) 분석과 컷 편집 계획까지만 하고 멈춘다. <out>.plan.json, <out>.review.json 을 쓴다
  eddi review --choices '{"g1":0}' -o <out.mp4>   반복 테이크 선택을 계획에 반영한다
  eddi render -o <out.mp4> [--style ..] [--caption-position ..] [--font ..]   저장된 계획대로 영상을 만든다

옵션:
  --type   영상 유형 (필수)
  --desc   영상 설명 (제품명·내용. STT 힌트와 편집 계획에 쓰임)
  --product 제품명 카드 (영상 처음 3초)
  --cta    CTA 문구 카드 (영상 마지막 3초)
  --hook   첫 장면 위에 띄울 후킹 문구 (없으면 AI 가 만든다)
  --style  자막 스타일 (${SubtitleStyle.options.join(" | ")})
  --font   자막 서체 (${CaptionFont.options.join(" | ")}, 기본 pretendard)
  --script 대본 문장(줄바꿈 가능). --script-file 로 파일을 줄 수도 있다. 있으면 대본 순서·문장대로 편집한다
  --reference 참고 이미지(최대 4장, 여러 번 쓸 수 있음). 원하는 결과의 모습을 AI 에게 보여 준다
  --prompt 다시 편집할 때 AI 에게 하는 추가 요청 (예: "후킹 문구는 ... 로")
  --caption-position  자막 세로 위치 (${CaptionPosition.options.join(" | ")}, 기본 bottom)
  --duration 영상 길이 상한(초, 5~${MAX_DURATION_SEC}, 기본 ${MAX_DURATION_SEC})
  --speed  제품 시연의 말 없는 장면 배속: auto | off (기본: 제품 시연만 auto)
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
  if (command !== "run" && command !== "plan" && command !== "review" && command !== "render") {
    console.error(USAGE);
    return command === undefined || command === "--help" ? 0 : 1;
  }

  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      type: { type: "string" },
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

  if (command === "render") {
    const saved = await readPlan(outPath);
    const plan = EditPlan.parse({ ...saved, template: { ...saved.template, ...template } });
    await renderStage(plan, outPath, { compose, onStep: (step) => console.log(`[${step}]`) });
    console.log(`출력: ${outPath}`);
    return 0;
  }

  const type = VideoType.safeParse(values.type);
  if (!type.success) return fail(`--type 은 ${VideoType.options.join(" | ")} 중 하나여야 합니다.`);
  if (positionals.length === 0) return fail("클립 파일이 필요합니다.");

  const duration = values.duration === undefined ? undefined : Number(values.duration);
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
    ...(values.reference?.length ? { references: values.reference.map((p) => resolve(cwd, p)) } : {}),
    template,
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

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
