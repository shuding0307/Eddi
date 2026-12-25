import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GlobalFonts } from "@napi-rs/canvas";
import type { CaptionFont } from "./schema.js";

const FONT_DIR = fileURLToPath(new URL("../assets/fonts/", import.meta.url));

type FontSpec = {
  label: string;
  /** canvas 에 등록하는 이름. 시스템 폰트와 겹치지 않게 접두어를 붙인다. */
  family: string;
  /** 굵기별 파일. 한 굵기뿐인 서체는 어떤 굵기를 요청해도 그 파일을 쓴다. */
  files: { weight: number; file: string }[];
};

/** 저장소에 번들한 한글 서체. 모두 SIL OFL 이라 상업 이용·재배포가 가능하다(라이선스 파일은 같은 폴더). */
export const FONTS: Record<CaptionFont, FontSpec> = {
  pretendard: {
    label: "Pretendard",
    family: "Eddi Pretendard",
    files: [
      { weight: 600, file: "Pretendard-SemiBold.otf" },
      { weight: 800, file: "Pretendard-ExtraBold.otf" },
    ],
  },
  "black-han-sans": {
    label: "블랙한산스",
    family: "Eddi Black Han Sans",
    files: [{ weight: 400, file: "BlackHanSans-Regular.ttf" }],
  },
  jua: {
    label: "주아",
    family: "Eddi Jua",
    files: [{ weight: 400, file: "Jua-Regular.ttf" }],
  },
};

let registered = false;

/** 번들 서체를 canvas 에 등록한다. 한 번만 하고, 파일이 없으면 시스템 기본 서체로 그려진다. */
export function registerFonts(): void {
  if (registered) return;
  registered = true;
  for (const spec of Object.values(FONTS)) {
    for (const { file } of spec.files) {
      const path = `${FONT_DIR}${file}`;
      if (existsSync(path)) GlobalFonts.registerFromPath(path, spec.family);
    }
  }
}

/** canvas `ctx.font` 문자열. 원하는 굵기에 가장 가까운 번들 굵기를 쓴다. */
export function fontCss(font: CaptionFont, wantWeight: number, px: number): string {
  registerFonts();
  const spec = FONTS[font];
  const weight = spec.files.reduce((best, f) =>
    Math.abs(f.weight - wantWeight) < Math.abs(best.weight - wantWeight) ? f : best,
  ).weight;
  return `${weight} ${px}px "${spec.family}", sans-serif`;
}
