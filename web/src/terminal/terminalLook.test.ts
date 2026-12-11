import { describe, expect, it } from "vitest";
import { lookOptions, lookStyle, standardTerminalLook, storedLook, terminalLookOf, themeWithLook } from "./terminalLook";

describe("ターミナルのカーソルと文字の描き方", () => {
  it("何も選んでいなければ、ブロックのカーソルが点滅し、太さは400と700になる", () => {
    expect(terminalLookOf(undefined, undefined)).toEqual(standardTerminalLook);
    expect(lookOptions(standardTerminalLook, true)).toMatchObject({ cursorStyle: "block", cursorBlink: true, fontWeight: 400, fontWeightBold: 700 });
  });

  it("接続の見た目が選んだ項目は、プリセットより先に使う", () => {
    const look = terminalLookOf({ cursorStyle: "underline" }, { cursorStyle: "bar", cursorWidth: 3, fontWeight: 300 });

    expect(look).toMatchObject({ cursorStyle: "underline", cursorWidth: 3, fontWeight: 300 });
  });

  it("接続の見た目が点滅を止めていれば、プリセットが何も言わなくても止める", () => {
    expect(terminalLookOf({ cursorBlink: false }, {}).cursorBlink).toBe(false);
  });

  it("点滅を選んでいても、点滅させてよくないあいだは点滅させない", () => {
    expect(lookOptions(standardTerminalLook, false).cursorBlink).toBe(false);
  });

  it("点滅を止めていれば、点滅させてよくても点滅させない", () => {
    expect(lookOptions({ ...standardTerminalLook, cursorBlink: false }, true).cursorBlink).toBe(false);
  });

  it("保存する形には、既定と違う項目だけを入れる", () => {
    expect(storedLook(standardTerminalLook)).toEqual({});
    expect(storedLook({ ...standardTerminalLook, cursorStyle: "bar", cursorBlink: false, minimumContrastRatio: 4.5 }))
      .toEqual({ cursorStyle: "bar", cursorBlink: false, minimumContrastRatio: 4.5 });
  });

  it("保存した形を読むと、保存する前の描き方に戻る", () => {
    const look = {
      ...standardTerminalLook, cursorInactiveStyle: "none" as const, cursorColor: "#ffcc00", selectionForeground: "#ffffff", fontWeightBold: 600,
      boldInBrightColors: false, lineHeight: 1.2, letterSpacing: 1, padding: 16, backgroundFit: "tile" as const, backgroundPosition: "top-left" as const,
    };

    expect(terminalLookOf(undefined, storedLook(look))).toEqual(look);
  });

  it("余白は、枠に置く変数で渡す。何も選んでいなければ、今までの 8px", () => {
    expect(lookStyle(standardTerminalLook)).toMatchObject({ "--terminal-padding": "8px" });
    expect(lookStyle({ ...standardTerminalLook, padding: 16 })).toMatchObject({ "--terminal-padding": "16px" });
  });

  it("自分で決めたカーソルと選択範囲の色だけを、配色の色と入れ替える", () => {
    const theme = { background: "#101014", cursor: "#eeeeee", selectionBackground: "#333355" };

    expect(themeWithLook(theme, { ...standardTerminalLook, cursorColor: "#ffcc00", selectionForeground: "#000000" }))
      .toEqual({ background: "#101014", cursor: "#ffcc00", selectionBackground: "#333355", selectionForeground: "#000000" });
    expect(themeWithLook(theme, standardTerminalLook)).toEqual(theme);
  });
});
