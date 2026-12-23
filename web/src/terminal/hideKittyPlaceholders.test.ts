import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { hideKittyPlaceholders } from "./hideKittyPlaceholders";

const terminals: Terminal[] = [];

afterEach(() => {
  for (const terminal of terminals.splice(0)) terminal.dispose();
});

const placeholder = "\u{10eeee}\u0305\u030d";

function hidingTerminal() {
  const terminal = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  terminals.push(terminal);
  const hiding = hideKittyPlaceholders(terminal);
  return {
    hiding,
    write: (output: string) => new Promise<void>((resolve) => terminal.write(output, resolve)),
    cell: (column: number) => terminal.buffer.active.getLine(0)!.getCell(column)!,
  };
}

// xterm.js の内部の名前（_inputHandler、print、_curAttrData）か属性のビットが変わると、ここが落ちる。
describe("置き場所文字を隠す", () => {
  it("置き場所文字だけを見えない属性で書き、前後の文字はそのまま書く", async () => {
    const { write, cell } = hidingTerminal();
    await write(`a${placeholder}${placeholder}b`);
    expect([0, 1, 2, 3].map((column) => cell(column).isInvisible() !== 0)).toEqual([false, true, true, false]);
    expect([0, 1, 2, 3].map((column) => cell(column).getChars())).toEqual(["a", placeholder, placeholder, "b"]);
  });

  it("プログラムが付けた色と属性を、置き場所文字にも後ろの文字にも残す", async () => {
    const { write, cell } = hidingTerminal();
    await write(`\u001b[1;38;2;1;2;3;48;5;4m${placeholder}b`);
    for (const column of [0, 1]) {
      expect(cell(column).getFgColor()).toBe(0x010203);
      expect(cell(column).getBgColor()).toBe(4);
      expect(cell(column).isBold()).not.toBe(0);
    }
    expect(cell(1).isInvisible()).toBe(0);
  });

  it("下線が無くても、置き場所文字の下線の色を残す", async () => {
    const { write, cell } = hidingTerminal();
    await write(`\u001b[58;5;7m${placeholder}`);
    expect(cell(0).isUnderlineColorPalette()).toBe(true);
    expect(cell(0).getUnderlineColor()).toBe(7);
  });

  it("結合文字が次の出力で届いても、同じマスに入る", async () => {
    const { write, cell } = hidingTerminal();
    await write("\u{10eeee}");
    await write("\u0305\u030db");
    expect(cell(0).getChars()).toBe(placeholder);
    expect(cell(0).isInvisible()).not.toBe(0);
    expect(cell(1).getChars()).toBe("b");
    expect(cell(1).isInvisible()).toBe(0);
  });

  it("やめたあとは、置き場所文字もふつうの文字として書く", async () => {
    const { hiding, write, cell } = hidingTerminal();
    hiding.dispose();
    await write(placeholder);
    expect(cell(0).isInvisible()).toBe(0);
  });
});
