import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { programBackgroundOf, rowBackground, xparseColour, type ProgramScreen } from "./programBackground";

const theme = { foreground: "#dddddd", background: "#000000", blue: "#0000ee" };

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

async function firstRow(data: string) {
  const view = new Terminal({ cols: 6, rows: 2, allowProposedApi: true });
  await write(view, data);
  return rowBackground(view.buffer.active.getLine(0), { cols: 6, theme });
}

describe("rowBackground", () => {
  it("is the colour a program painted across the whole row, from the palette or as a true colour", async () => {
    expect(await firstRow("\x1b[44m\x1b[2K")).toBe("#0000ee");
    expect(await firstRow("\x1b[48;2;16;32;48m\x1b[2Kvim")).toBe("#102030");
  });

  it("is nothing when part of the row keeps the terminal's own background or another colour", async () => {
    expect(await firstRow("\x1b[44mhalf")).toBeUndefined();
    expect(await firstRow("\x1b[44m\x1b[2K\x1b[41mx")).toBeUndefined();
    expect(await firstRow("plain")).toBeUndefined();
  });

  it("takes the text colour of inverse cells as their background", async () => {
    expect(await firstRow("\x1b[7;34mstatus")).toBe("#0000ee");
  });
});

const painted: ProgramScreen = { setByProgram: null, fullScreen: true, topRow: "#102030", bottomRow: "#102030", bodyPainted: true, redrawing: false };

describe("programBackgroundOf", () => {
  it("fills with the colour a full-screen program painted from the top row to the bottom row", () => {
    expect(programBackgroundOf("auto", painted, null)).toBe("#102030");
  });

  it("does not fill for one-colour output on the normal screen unless set to always", () => {
    const output = { ...painted, fullScreen: false };
    expect(programBackgroundOf("auto", output, null)).toBeNull();
    expect(programBackgroundOf("always", output, null)).toBe("#102030");
  });

  it("does not start filling for bars at the top and bottom over an unpainted screen", () => {
    expect(programBackgroundOf("auto", { ...painted, bodyPainted: false }, null)).toBeNull();
  });

  it("does not start filling when only one edge row has the colour", () => {
    expect(programBackgroundOf("auto", { ...painted, topRow: "#303030" }, null)).toBeNull();
    expect(programBackgroundOf("auto", { ...painted, bottomRow: undefined }, null)).toBeNull();
  });

  it("keeps the colour while one edge row still shows it, as when Vim's cursor line reaches the top", () => {
    expect(programBackgroundOf("auto", { ...painted, topRow: "#303030" }, "#102030")).toBe("#102030");
    expect(programBackgroundOf("auto", { ...painted, topRow: "#303030", bottomRow: "#404040" }, "#102030")).toBeNull();
  });

  it("keeps the colour while a full-screen program has yet to repaint after the terminal was resized", () => {
    const resized = { ...painted, topRow: undefined, bottomRow: undefined, bodyPainted: false, redrawing: true };
    expect(programBackgroundOf("auto", resized, "#102030")).toBe("#102030");
    expect(programBackgroundOf("always", { ...resized, fullScreen: false }, "#102030")).toBeNull();
  });

  it("uses a background colour the program set, on any screen", () => {
    const setByProgram = { setByProgram: "#fdf6e3", fullScreen: false, topRow: undefined, bottomRow: undefined, bodyPainted: false, redrawing: false };
    expect(programBackgroundOf("auto", setByProgram, null)).toBe("#fdf6e3");
  });

  it("uses nothing when off", () => {
    expect(programBackgroundOf("off", { ...painted, setByProgram: "#fdf6e3" }, "#102030")).toBeNull();
  });
});

describe("xparseColour", () => {
  it("reads the forms xterm accepts", () => {
    expect(xparseColour("rgb:10/20/30")).toBe("#102030");
    expect(xparseColour("rgb:f/0/8")).toBe("#ff0088");
    expect(xparseColour("rgb:ffff/0000/8080")).toBe("#ff0080");
    expect(xparseColour("#ABC")).toBe("#a0b0c0");
    expect(xparseColour("#102030")).toBe("#102030");
    expect(xparseColour("#ffff00008080")).toBe("#ff0080");
  });

  it("reads nothing from a name or a broken spec", () => {
    expect(xparseColour("navy")).toBeUndefined();
    expect(xparseColour("rgb:10/20")).toBeUndefined();
    expect(xparseColour("#12345")).toBeUndefined();
  });
});
