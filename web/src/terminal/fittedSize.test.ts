import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fittedTerminalSize, type TerminalDrawing } from "./fittedSize";

// 13px の等幅フォントを、画面の拡大率 2.625 のスマホで描くときの、1字の幅と高さ。
const character = { width: 7.826, fontBoundingBoxAscent: 12, fontBoundingBoxDescent: 3 };
const drawing: TerminalDrawing = { fontFamily: "monospace", fontSize: 13, lineHeight: 1, letterSpacing: 0, webgl: true, padding: 8, scrollbarWidth: 14 };
const host = { width: 372.5, height: 400 };

beforeEach(() => {
  vi.stubGlobal("devicePixelRatio", 2.625);
  vi.stubGlobal("OffscreenCanvas", class {
    getContext() { return { font: "", measureText: () => character }; }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("組み立てる前に計算する、ターミナルの桁数と行数", () => {
  it("WebGL は文字の幅を画素に切り下げて描くので、DOM より桁が多く入る", () => {
    expect(fittedTerminalSize(host, drawing)).toEqual({ cols: 44, rows: 25 });
    expect(fittedTerminalSize(host, { ...drawing, webgl: false })).toEqual({ cols: 43, rows: 25 });
  });

  it("余白とスクロールバーと字の間隔が広いほど、桁が少なくなる", () => {
    expect(fittedTerminalSize(host, { ...drawing, padding: 32 })?.cols).toBe(38);
    expect(fittedTerminalSize(host, { ...drawing, scrollbarWidth: 0 })?.cols).toBe(46);
    expect(fittedTerminalSize(host, { ...drawing, letterSpacing: 3 })?.cols).toBe(39);
  });

  it("sshcエンジンが断る、1000を超える桁数と行数は渡さない", () => {
    expect(fittedTerminalSize({ width: 7_650, height: 400 }, drawing)?.cols).toBe(1000);
    expect(fittedTerminalSize({ width: 7_700, height: 400 }, drawing)).toBeNull();
    expect(fittedTerminalSize({ width: 400, height: 16_000 }, drawing)).toBeNull();
  });

  it("文字を測れないブラウザと、まだ広さの無い箱では、計算しない", () => {
    expect(fittedTerminalSize({ width: 0, height: 0 }, drawing)).toBeNull();
    vi.stubGlobal("OffscreenCanvas", undefined);
    expect(fittedTerminalSize(host, drawing)).toBeNull();
  });
});
