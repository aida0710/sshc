import { describe, expect, it } from "vitest";
import { paletteAttributes, paletteChoices } from "./customPalettes";
import type { TerminalPalette } from "./paletteColors";

const harbor: TerminalPalette = {
  id: "5f3a9c",
  name: "港",
  colors: {
    background: "#101418", foreground: "#d8dee9", cursor: "#ffcc00", selection: "#2e3440",
    black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0",
    brightBlack: "#4c566a", brightRed: "#d08770", brightGreen: "#b5d19c", brightYellow: "#f0d399", brightBlue: "#8fbcbb", brightMagenta: "#c895bf", brightCyan: "#93ccdc", brightWhite: "#eceff4",
  },
};

describe("ユーザーが作った配色", () => {
  it("選んだ配色の色を、ターミナルの色の変数として置く", () => {
    expect(paletteAttributes(harbor.id, [harbor])).toEqual({ style: expect.objectContaining({ "--ui-term-bg": "#101418" }) });
  });

  it("用意した配色は、名前の属性で当てる", () => {
    expect(paletteAttributes("dracula", [harbor])).toEqual({ "data-term-palette": "dracula", style: {} });
  });

  it("配色を選んでいなければ、何も当てない", () => {
    expect(paletteAttributes("", [harbor])).toEqual({ style: {} });
  });

  it("選べる配色は、用意した配色のあとに作った配色を並べる", () => {
    const choices = paletteChoices([harbor]);
    expect(choices[0]?.name).toBe("solarized-dark");
    expect(choices.at(-1)).toEqual({ name: harbor.id, label: "港" });
  });
});
