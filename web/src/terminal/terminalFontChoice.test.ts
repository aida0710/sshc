import { describe, expect, it } from "vitest";
import { defaultStack, fontStack } from "../ui/monospaceFonts";
import { fontFamilyInput, storedFontFamily, terminalFontStack } from "./terminalFontChoice";

describe("ターミナルのフォントの選び方", () => {
  it("名前で書いた並びは、名前ごとに引用符で囲み、既定の並びを後ろに続ける", () => {
    expect(terminalFontStack({ name: "", family: "Cascadia Code, 3270 Nerd Font" })).toBe(`"Cascadia Code", "3270 Nerd Font", ${defaultStack}`);
  });

  it("名前で書いた並びがあれば、用意したフォントより先に使う", () => {
    expect(terminalFontStack({ name: "jetbrains-mono", family: "Consolas" })).toBe(`"Consolas", ${defaultStack}`);
  });

  it("並びが空なら、用意したフォントの並びを使う", () => {
    expect(terminalFontStack({ name: "jetbrains-mono", family: " , " })).toBe(fontStack("jetbrains-mono"));
  });

  it("欄に打った引用符・セミコロン・括弧は除く", () => {
    expect(fontFamilyInput(`"Fira Code"; color: red()`)).toBe("Fira Code color red");
  });

  it("日本語の名前は、そのまま使える", () => {
    expect(fontFamilyInput("ＭＳ ゴシック, Noto Sans Mono CJK JP")).toBe("ＭＳ ゴシック, Noto Sans Mono CJK JP");
  });

  it("保存する形は、空の名前を落とし、名前の前後の空白を除いて「, 」で区切る", () => {
    expect(storedFontFamily(" Fira Code ,, Consolas ,")).toBe("Fira Code, Consolas");
    expect(storedFontFamily(" , ")).toBe("");
  });
});
