#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { composeVideo } from "./compose.js";
import { runPipeline } from "./pipeline.js";
import { loadDotEnv } from "./env.js";
import { createProviders } from "./providers-select.js";
import { MAX_DURATION_SEC, SubtitleStyle, VideoType } from "./schema.js";

loadDotEnv();

const USAGE = `사용법: eddi run --type <talking-head|reaction|product-demo> --desc "<영상 설명>" -o <out.mp4> <클립...>

옵션:
  --type   영상 유형 (필수)
  --desc   영상 설명 (제품명·내용. STT 힌트와 편집 계획에 쓰임)
  --product 제품명 카드 (영상 처음 3초)
  --cta    CTA 문구 카드 (영상 마지막 3초)
  --style  자막 스타일 (${SubtitleStyle.options.join(" | ")})
  --duration 영상 길이 상한(초, 5~${MAX_DURATION_SEC}, 기본 ${MAX_DURATION_SEC})
  --speed  제품 시연의 말 없는 장면 배속: auto | off (기본: 제품 시연만 auto)
  --no-auto-rotate  옆으로 누운 가로 영상을 AI 로 확인해 세우는 기능 끄기
  -o       출력 파일 (기본: out.mp4)

환경 변수 (루트 .env 도 읽음):
  GEMINI_API_KEY     있으면 Gemini 로 편집 계획을 만든다 (기본 모델: gemini-3.8-flash)
  ANTHROPIC_API_KEY  Gemini 키가 없을 때 Claude 를 쓴다
  EDDI_MODEL         사용할 모델 이름
  키가 모두 없으면 규칙 기반 mock 을 쓴다`;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== "run") {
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
      style: { type: "string" },
      duration: { type: "string" },
      speed: { type: "string" },
      "no-auto-rotate": { type: "boolean", default: false },
      o: { type: "string", short: "o", default: "out.mp4" },
    },
  });

  const type = VideoType.safeParse(values.type);
  if (!type.success) {
    console.error(`--type 은 ${VideoType.options.join(" | ")} 중 하나여야 합니다.\n\n${USAGE}`);
    return 1;
  }
  if (positionals.length === 0) {
    console.error(`클립 파일이 필요합니다.\n\n${USAGE}`);
    return 1;
  }

  const style = values.style === undefined ? undefined : SubtitleStyle.safeParse(values.style);
  if (style && !style.success) {
    console.error(`--style 은 ${SubtitleStyle.options.join(" | ")} 중 하나여야 합니다.\n\n${USAGE}`);
    return 1;
  }

  const duration = values.duration === undefined ? undefined : Number(values.duration);
  if (duration !== undefined && !(duration >= 5 && duration <= MAX_DURATION_SEC)) {
    console.error(`--duration 은 5~${MAX_DURATION_SEC} 사이의 초 단위 숫자여야 합니다.\n\n${USAGE}`);
    return 1;
  }
  if (values.speed !== undefined && values.speed !== "auto" && values.speed !== "off") {
    console.error(`--speed 는 auto | off 중 하나여야 합니다.\n\n${USAGE}`);
    return 1;
  }

  // npm 워크스페이스 스크립트는 패키지 폴더에서 실행되므로, 사용자가 명령을 친 위치 기준으로 경로를 푼다.
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const outPath = resolve(cwd, values.o ?? "out.mp4");
  const providers = createProviders();
  console.log(`AI: ${providers.label} / STT: ${providers.sttLabel}`);
  const result = await runPipeline({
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
    template: {
      ...(values.product ? { productName: values.product } : {}),
      ...(values.cta ? { cta: values.cta } : {}),
      ...(style?.success ? { subtitleStyle: style.data } : {}),
    },
    compose: (plan, base, out) =>
      composeVideo(plan, base, out, { workDir: outPath.replace(/\.[^.]+$/, "") + ".overlays" }),
    onStep: (step) => console.log(`[${step}]`),
    onInfo: (message) => console.log(`참고: ${message}`),
  });

  console.log(`계획: ${result.planPath} (${result.planSource})`);
  for (const err of result.planErrors) console.log(`  계획 재시도: ${err}`);
  if (providers.meter) {
    const t = providers.meter.total();
    console.log(`토큰: 입력 ${t.inputTokens} / 출력 ${t.outputTokens} (호출 ${t.calls}회)`);
  }
  console.log(`출력: ${result.outPath}`);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
