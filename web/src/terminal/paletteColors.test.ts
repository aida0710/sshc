import { describe, expect, it } from "vitest";
import { hexColor, paletteStyle, shownColor } from "./paletteColors";

describe("配色の色の読み方", () => {
  it("#rgb と #rrggbb と rgb() を、小文字の #rrggbb にする", () => {
    expect(hexColor("#ABC")).toBe("#aabbcc");
    expect(hexColor("#1F2A44")).toBe("#1f2a44");
    expect(hexColor("rgb(7 54 66)")).toBe("#073642");
    expect(hexColor("rgb(7, 54, 66)")).toBe("#073642");
  });

  it("透かしのある色は、下の色に重ねた色にする", () => {
    expect(hexColor("rgb(255 255 255 / 0.5)", "#000000")).toBe("#808080");
    expect(hexColor("#ffffff80", "#000000")).toBe("#808080");
  });

  it("色として読めなければ、null", () => {
    expect(hexColor("var(--ui-term-bg)")).toBeNull();
    expect(hexColor("red")).toBeNull();
  });

  it("要素に当たっている色を、縮めた書き方でも読み、透かしのある色は地の色に重ねる", () => {
    const element = document.createElement("span");
    element.style.setProperty("--ui-term-bg", "#fff");
    element.style.setProperty("--ui-term-selection", "#00000080");

    expect(shownColor(element, "--ui-term-bg")).toBe("#ffffff");
    expect(shownColor(element, "--ui-term-selection")).toBe("#7f7f7f");
    expect(shownColor(element, "--ui-term-fg")).toBeNull();
  });

  it("配色の色を、ターミナルの色の変数に置く", () => {
    const style = paletteStyle({
      background: "#101418", foreground: "#d8dee9", cursor: "#ffcc00", selection: "#2e3440",
      black: "#000000", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0",
      brightBlack: "#4c566a", brightRed: "#d08770", brightGreen: "#b5d19c", brightYellow: "#f0d399", brightBlue: "#8fbcbb", brightMagenta: "#c895bf", brightCyan: "#93ccdc", brightWhite: "#eceff4",
    });
    expect(style).toMatchObject({ "--ui-term-bg": "#101418", "--ui-term-fg": "#d8dee9", "--ui-term-bright-black": "#4c566a" });
  });
});
