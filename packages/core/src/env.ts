import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 저장소 루트(`packages/core/src` 기준 세 단계 위)나 실행 위치의 `.env` 를 읽는다. 이미 설정된 환경변수는 덮어쓰지 않는다. */
export function loadDotEnv(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.INIT_CWD && join(process.env.INIT_CWD, ".env"),
    join(process.cwd(), ".env"),
    resolve(here, "../../../.env"),
  ];
  for (const file of candidates) {
    if (file && existsSync(file)) {
      process.loadEnvFile(file);
      return file;
    }
  }
  return undefined;
}
