import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import type { ProgramBackgroundFill } from "./programBackground";
import { watchProgramBackground } from "./programBackgroundWatch";

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

function watched(fill: ProgramBackgroundFill = "auto") {
  const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true, theme: { background: "#000000" } });
  const colours: (string | null)[] = [];
  const setting = { fill };
  const watch = watchProgramBackground(view, { fill: () => setting.fill, changed: (colour) => colours.push(colour) });
  return { view, colours, watch, setting };
}

// 代替画面に入り、地を塗って消す。Vim などが起動したときの形である。
const vimStarts = "\x1b[?1049h\x1b[48;2;16;32;48m\x1b[2J\x1b[H";
const vimQuits = "\x1b[0m\x1b[?1049l";

describe("watchProgramBackground", () => {
  it("takes the colour a full-screen program paints, and gives it back when the program quits", async () => {
    const { view, colours } = watched();
    await write(view, vimStarts);
    expect(colours).toEqual(["#102030"]);
    await write(view, vimQuits);
    expect(colours).toEqual(["#102030", null]);
  });

  it("takes a background colour the program sets with OSC 11 until it resets it with OSC 111", async () => {
    const { view, colours } = watched();
    await write(view, "\x1b]11;rgb:fd/f6/e3\x07");
    expect(colours).toEqual(["#fdf6e3"]);
    await write(view, "\x1b]11;?\x07");
    expect(colours).toEqual(["#fdf6e3"]);
    await write(view, "\x1b]111\x07");
    expect(colours).toEqual(["#fdf6e3", null]);
  });

  it("forgets the set colour when the terminal is given its colour scheme again, as xterm.js does", async () => {
    const { view, colours, watch } = watched();
    await write(view, "\x1b]11;#fdf6e3\x07");
    view.options.theme = { background: "#000000" };
    watch.themeReplaced();
    expect(colours).toEqual(["#fdf6e3", null]);
  });

  it("leaves a full-screen program alone that puts one-colour bars at the top and bottom only", async () => {
    const { view, colours } = watched();
    // 1行目と4行目だけを同じ色で端まで塗る。間の行は塗らない（ncdu のような形）。
    await write(view, "\x1b[?1049h\x1b[48;2;16;32;48m\x1b[H\x1b[K\x1b[4;1H\x1b[K\x1b[0m");
    expect(colours).toEqual([]);
  });

  it("keeps the colour through a resize until the program paints the new rows", async () => {
    const { view, colours } = watched();
    await write(view, vimStarts);
    // 大きくすると、増えた列と行は塗られていない。プログラムが塗り直すまで色を保つ。
    view.resize(30, 6);
    expect(colours).toEqual(["#102030"]);
    await write(view, "\x1b[48;2;16;32;48m\x1b[2J");
    expect(colours).toEqual(["#102030"]);
    await write(view, vimQuits);
    expect(colours).toEqual(["#102030", null]);
  });

  it("leaves a screen full of one-colour output alone", async () => {
    const { view, colours } = watched();
    await write(view, "\x1b[44m" + "x".repeat(80));
    expect(colours).toEqual([]);
  });

  it("follows the setting when it is turned off and on", async () => {
    const { view, colours, watch, setting } = watched();
    await write(view, vimStarts);
    setting.fill = "off";
    watch.refresh();
    setting.fill = "auto";
    watch.refresh();
    expect(colours).toEqual(["#102030", null, "#102030"]);
  });

  it("stops watching once disposed", async () => {
    const { view, colours, watch } = watched();
    watch.dispose();
    await write(view, vimStarts);
    expect(colours).toEqual([]);
  });
});
