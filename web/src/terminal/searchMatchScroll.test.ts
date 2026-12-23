import { describe, expect, it } from "vitest";
import { topLineClearOfBar } from "./searchMatchScroll";

// 40行の画面の上の7行を帯が隠している。スクロールバックの100行目が画面のいちばん上にある。
const phone = { topLine: 100, rows: 40, coveredRows: 7 };
const oneLine = (line: number) => ({ firstLine: line, lastLine: line });

describe("topLineClearOfBar", () => {
  it("帯より下にある一致では、動かさない", () => {
    expect(topLineClearOfBar({ ...phone, ...oneLine(107) })).toBe(100);
    expect(topLineClearOfBar({ ...phone, ...oneLine(139) })).toBe(100);
  });

  it("帯の下に隠れた一致は、帯のすぐ下に出るまで動かす", () => {
    expect(topLineClearOfBar({ ...phone, ...oneLine(106) })).toBe(99);
    expect(topLineClearOfBar({ ...phone, ...oneLine(100) })).toBe(93);
  });

  it("折り返して続く一致は、最初の行から見えるように動かす", () => {
    expect(topLineClearOfBar({ ...phone, firstLine: 105, lastLine: 108 })).toBe(98);
  });

  it("帯より下に収まらない低い画面では、一致の最後の行を画面の外へ出さない", () => {
    expect(topLineClearOfBar({ topLine: 100, rows: 6, coveredRows: 7, ...oneLine(102) })).toBe(97);
  });

  it("スクロールバックの先頭より上へは動かさない", () => {
    expect(topLineClearOfBar({ topLine: 2, rows: 40, coveredRows: 7, ...oneLine(3) })).toBe(0);
  });
});
