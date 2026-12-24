import { describe, expect, it } from "vitest";
import { DEFAULT_WHISPER_MODEL, WhisperCppStt, parseWhisperJson, whisperCppAvailable } from "../src/stt/whisper-cpp.js";
import { createProviders } from "../src/providers-select.js";
import { MockStt } from "../src/mocks.js";
import { existsSync } from "node:fs";
import { join } from "node:path";

const fixture = join(__dirname, "../../../.work/fixtures/talk-landscape.mp4");
const live = whisperCppAvailable({ model: DEFAULT_WHISPER_MODEL }) && existsSync(fixture);

describe("parseWhisperJson", () => {
  it("단어별 밀리초를 초로 바꾸고 빈 토큰·끝 문장부호를 지운다", () => {
    const t = parseWhisperJson("a", "ko", {
      transcription: [
        { text: "", offsets: { from: 0, to: 1500 } },
        { text: " 안녕하세요,", offsets: { from: 1500, to: 2290 } },
        { text: " 소개합니다.", offsets: { from: 4740, to: 5500 } },
      ],
    });
    expect(t.words).toEqual([
      { text: "안녕하세요", start: 1.5, end: 2.29 },
      { text: "소개합니다", start: 4.74, end: 5.5 },
    ]);
    expect(t.text).toBe("안녕하세요 소개합니다");
  });

  it("transcription 이 없으면 빈 대본", () => {
    expect(parseWhisperJson("a", "ko", {}).words).toEqual([]);
  });
});

describe("STT 선택", () => {
  it("모델 파일이 없으면 mock", () => {
    const p = createProviders({ EDDI_WHISPER_MODEL: "/nonexistent/model.bin" });
    expect(p.stt).toBeInstanceOf(MockStt);
  });
});

describe.skipIf(!live)("WhisperCppStt (로컬 모델 필요)", () => {
  it("한국어 픽스처를 받아 쓴다", async () => {
    const stt = new WhisperCppStt({ model: DEFAULT_WHISPER_MODEL });
    const t = await stt.transcribe({
      clip: { id: "c1", path: fixture, duration: 11, width: 1920, height: 1080, hasAudio: true } as never,
    });
    expect(t.words.length).toBeGreaterThan(5);
    expect(t.text).toContain("배터리");
  }, 120_000);
});
