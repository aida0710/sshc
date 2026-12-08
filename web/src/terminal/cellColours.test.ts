import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { cellBackground, cellForeground, paletteColour } from "./cellColours";

const theme = { foreground: "#dddddd", background: "#000000", red: "#ff0000", brightBlue: "#8888ff" };

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

describe("paletteColour", () => {
  it("takes the 16 colours from the theme, and the cube and the greys as xterm defines them", () => {
    expect(paletteColour(1, theme)).toBe("#ff0000");
    expect(paletteColour(12, theme)).toBe("#8888ff");
    expect(paletteColour(16, theme)).toBe("#000000");
    expect(paletteColour(196, theme)).toBe("#ff0000");
    expect(paletteColour(232, theme)).toBe("#080808");
    expect(paletteColour(255, theme)).toBe("#eeeeee");
  });
});

describe("cell colours", () => {
  it("reads a numbered colour from the palette, a true colour as it is, and nothing for the defaults", async () => {
    const view = new Terminal({ cols: 10, rows: 2, allowProposedApi: true });
    await write(view, "\x1b[31;48;2;16;32;48ma\x1b[0mb");
    const line = view.buffer.active.getLine(0)!;
    expect(cellForeground(line.getCell(0)!, theme)).toBe("#ff0000");
    expect(cellBackground(line.getCell(0)!, theme)).toBe("#102030");
    expect(cellForeground(line.getCell(1)!, theme)).toBeUndefined();
    expect(cellBackground(line.getCell(1)!, theme)).toBeUndefined();
  });
});
