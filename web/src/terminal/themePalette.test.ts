import { describe, expect, it } from "vitest";
import { followTheme, paletteForScheme } from "./themePalette";

describe("画面のテーマに合わせた配色", () => {
  it("ライトのテーマのあいだは、ライト用に選んだ配色を使う", () => {
    expect(paletteForScheme({ palette: "dracula", lightPalette: "github-light", scheme: "light" })).toBe("github-light");
  });

  it("ダークのテーマのあいだは、ライト用の配色を選んでいても、もとの配色を使う", () => {
    expect(paletteForScheme({ palette: "dracula", lightPalette: "github-light", scheme: "dark" })).toBe("dracula");
  });

  it("ライト用を選んでいなければ、どちらのテーマでも同じ配色を使う", () => {
    expect(paletteForScheme({ palette: "dracula", lightPalette: "", scheme: "light" })).toBe("dracula");
  });

  it("ライト用に「テーマに合わせる」を選ぶと、ライトのテーマのあいだは画面のテーマの色を使う", () => {
    expect(paletteForScheme({ palette: "dracula", lightPalette: followTheme, scheme: "light" })).toBe("");
  });
});
