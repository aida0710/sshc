import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { screenPreviewOf } from "./screenPreview";

const theme = { foreground: "#dddddd", background: "#101010", red: "#ff0000", green: "#00ff00" };

function terminal(rows = 3, cols = 20): Terminal {
  return new Terminal({ cols, rows, allowProposedApi: true, theme });
}

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

describe("screenPreviewOf", () => {
  it("見た目が同じ字をまとめ、色と太字を写し、行の終わりの空白は描かない", async () => {
    const view = terminal();
    await write(view, "\x1b[31mred\x1b[0m plain \x1b[1mbold\x1b[0m   ");

    const preview = screenPreviewOf(view);

    expect(preview.rows[0]).toEqual([
      { text: "red", colour: "#ff0000", bold: false, dim: false },
      { text: " plain ", bold: false, dim: false },
      { text: "bold", bold: true, dim: false },
    ]);
    expect(preview).toMatchObject({ cols: 20, background: "#101010", foreground: "#dddddd" });
  });

  it("反転した字は、字と地の色を入れ替える", async () => {
    const view = terminal();
    await write(view, "\x1b[7m\x1b[32mok\x1b[0m");

    expect(screenPreviewOf(view).rows[0]).toEqual([{ text: "ok", colour: "#101010", fill: "#00ff00", bold: false, dim: false }]);
  });

  it("幅の広い字は1字として写す", async () => {
    const view = terminal();
    await write(view, "日本語");

    expect(screenPreviewOf(view).rows[0]).toEqual([{ text: "日本語", bold: false, dim: false }]);
  });

  it("流れて上へ出た行ではなく、いちばん下の1画面を写す", async () => {
    const view = terminal(2);
    await write(view, "r100\r\nmirage\r\npelican");

    expect(screenPreviewOf(view).rows.map((runs) => runs.map((run) => run.text).join(""))).toEqual(["mirage", "pelican"]);
  });

  it("透けている地の色は持たない（背景の画像のターミナル）", () => {
    const view = new Terminal({ cols: 10, rows: 2, allowProposedApi: true, theme: { ...theme, background: "#00000000" } });

    expect(screenPreviewOf(view).background).toBeUndefined();
  });
});
