import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SttInput, SttProvider, Transcript, Word } from "../providers.js";

const run = promisify(execFile);

export const DEFAULT_WHISPER_MODEL = join(homedir(), ".cache", "eddi", "models", "ggml-small.bin");

type WhisperJson = {
  transcription?: { text: string; offsets: { from: number; to: number } }[];
};

const TRAILING_PUNCT = /[.,!?…。、]+$/u;

/** `whisper-cli -ojf -ml 1` 출력(단어 하나씩, 밀리초 offsets)을 Transcript 로 바꾼다. */
export function parseWhisperJson(clipId: string, language: string, json: WhisperJson): Transcript {
  const words: Word[] = [];
  for (const t of json.transcription ?? []) {
    const text = t.text.trim().replace(TRAILING_PUNCT, "");
    if (!text) continue;
    words.push({ text, start: t.offsets.from / 1000, end: t.offsets.to / 1000 });
  }
  return { clipId, language, text: words.map((w) => w.text).join(" "), words };
}

export type WhisperCppOptions = {
  /** ggml 모델 파일 경로 */
  model: string;
  /** whisper-cli 실행 파일 이름 또는 경로 */
  bin?: string;
  language?: string;
};

export function whisperCppAvailable(opts: { model: string; bin?: string }): boolean {
  return existsSync(opts.model);
}

/** 로컬 whisper.cpp 로 음성을 받아 쓴다. 영상 설명은 initial prompt 로 넘겨 제품명 인식을 돕는다. */
export class WhisperCppStt implements SttProvider {
  constructor(private readonly opts: WhisperCppOptions) {}

  async transcribe({ clip, hint }: SttInput): Promise<Transcript> {
    const language = this.opts.language ?? "ko";
    if (!clip.hasAudio) return { clipId: clip.id, language, text: "", words: [] };

    const dir = await mkdtemp(join(tmpdir(), "eddi-stt-"));
    try {
      const wav = join(dir, "audio.wav");
      await run("ffmpeg", ["-y", "-loglevel", "error", "-i", clip.path, "-vn", "-ac", "1", "-ar", "16000", wav]);

      const out = join(dir, "out");
      const args = ["-m", this.opts.model, "-f", wav, "-l", language, "-ojf", "-ml", "1", "-sow", "-np", "-of", out];
      if (hint) args.push("--prompt", hint);
      await run(this.opts.bin ?? "whisper-cli", args, { maxBuffer: 64 * 1024 * 1024 });

      const json = JSON.parse(await readFile(`${out}.json`, "utf8")) as WhisperJson;
      return parseWhisperJson(clip.id, language, json);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
