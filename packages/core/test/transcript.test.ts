import { describe, expect, it } from "vitest";
import { dropSilentWords } from "../src/transcript.js";

const clip = { id: "a", path: "a.mp4", duration: 10, width: 1920, height: 1080, rotation: 0, hasAudio: true };
const tr = (words: [string, number, number][]) => ({
  clipId: "a",
  language: "ko",
  text: words.map((w) => w[0]).join(" "),
  words: words.map(([text, start, end]) => ({ text, start, end })),
});

describe("dropSilentWords", () => {
  it("무음에서만 나온 환각 문장을 지운다", () => {
    const r = dropSilentWords(tr([["감사합니다", 0, 5.5]]), clip, [{ start: 0, end: 10 }]);
    expect(r.words).toEqual([]);
    expect(r.text).toBe("");
  });

  it("앞 무음을 포함해 늘어난 단어는 말하는 구간과 겹치면 남긴다", () => {
    const t = tr([["크기가", 5.5, 6.34]]);
    expect(dropSilentWords(t, clip, [{ start: 5.5, end: 6.0 }])).toBe(t);
  });

  it("바뀐 게 없으면 같은 객체를 돌려준다", () => {
    const t = tr([["안녕", 1, 1.5]]);
    expect(dropSilentWords(t, clip, [])).toBe(t);
  });
});
