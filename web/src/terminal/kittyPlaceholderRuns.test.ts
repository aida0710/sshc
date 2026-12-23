import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { hideKittyPlaceholders } from "./hideKittyPlaceholders";
import { kittyPlaceholderMarks } from "./kittyPlaceholderMarkTable.generated";
import { placeholderRuns } from "./kittyPlaceholderRuns";
import { applyCurrentUnicodeWidths } from "./unicodeWidths";

const terminals: Terminal[] = [];

afterEach(() => {
  for (const terminal of terminals.splice(0)) terminal.dispose();
});

const columns = 300;

// 番号を、その順番の結合文字で付けた置き場所文字。仕様の例は 0 が U+0305、1 が U+030D、2 が U+030E。
function placeholder(...numbers: number[]): string {
  return String.fromCodePoint(0x10eeee, ...numbers.map((number) => kittyPlaceholderMarks[number]!));
}

async function runsOf(output: string) {
  const terminal = new Terminal({ cols: columns, rows: 2, allowProposedApi: true });
  terminals.push(terminal);
  applyCurrentUnicodeWidths(terminal);
  hideKittyPlaceholders(terminal);
  await new Promise<void>((resolve) => terminal.write(output, resolve));
  const buffer = terminal.buffer.active;
  return placeholderRuns(buffer.getLine(0)!, columns, buffer.getNullCell());
}

const image42 = "\u001b[38;5;42m";

describe("置き場所文字を読む", () => {
  it("行と列を付けた置き場所文字を、1つの並びにまとめる", async () => {
    expect(await runsOf(`ab${image42}\u{10eeee}\u030d\u0305\u{10eeee}\u030d\u030d`)).toEqual([
      { imageId: 42, placementId: 0, imageRow: 1, imageColumn: 0, column: 2, cells: 2 },
    ]);
  });

  it("24ビットの色と3つ目の結合文字から、画像の番号を組み立てる", async () => {
    expect(await runsOf(`\u001b[38;2;151;96;231m${placeholder(0, 0)}`)).toMatchObject([{ imageId: 9920743 }]);
    expect(await runsOf(`${image42}${placeholder(0, 0, 2)}`)).toMatchObject([{ imageId: 33554474 }]);
  });

  it("下線の色から、配置の番号を読む", async () => {
    expect(await runsOf(`${image42}\u001b[58;5;7m${placeholder(0, 0)}`)).toMatchObject([{ placementId: 7 }]);
  });

  it("省いた行と列と上位の番号を、左隣から補う", async () => {
    const expected = [{ imageId: 33554474, placementId: 0, imageRow: 1, imageColumn: 4, column: 0, cells: 3 }];
    expect(await runsOf(`${image42}${placeholder(1, 4, 2)}${placeholder()}${placeholder()}`)).toEqual(expected);
    expect(await runsOf(`${image42}${placeholder(1, 4, 2)}${placeholder(1)}${placeholder(1)}`)).toEqual(expected);
    expect(await runsOf(`${image42}${placeholder(1, 4, 2)}${placeholder(1, 5)}${placeholder(1, 6)}`)).toEqual(expected);
  });

  it("左隣が別の画像か別の行なら、補わずに先頭から数える", async () => {
    expect(await runsOf(`${image42}${placeholder(1, 4)}\u001b[38;5;43m${placeholder()}`)).toMatchObject([
      { imageId: 42, imageRow: 1, imageColumn: 4 },
      { imageId: 43, imageRow: 0, imageColumn: 0 },
    ]);
    expect(await runsOf(`${image42}${placeholder(1, 4)}${placeholder(2)}`)).toMatchObject([
      { imageRow: 1, imageColumn: 4 },
      { imageRow: 2, imageColumn: 0 },
    ]);
  });

  it("間に別の文字があれば、並びを分ける", async () => {
    expect(await runsOf(`${image42}${placeholder(0, 0)} ${placeholder(0, 2)}`)).toMatchObject([
      { imageColumn: 0, column: 0, cells: 1 },
      { imageColumn: 2, column: 2, cells: 1 },
    ]);
  });

  it("番号の結合文字は、どれもマスを増やさない", async () => {
    const everyColumn = Array.from({ length: 256 }, (_, column) => placeholder(0, column)).join("");
    expect(await runsOf(`${image42}${everyColumn}`)).toMatchObject([{ imageColumn: 0, column: 0, cells: 256 }]);
  });
});
