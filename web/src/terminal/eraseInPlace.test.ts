import { Terminal } from "@xterm/xterm";
import { describe, expect, test } from "vitest";
import { attachEraseInPlace } from "./eraseInPlace";

const rows = 6;

// createTerminalView.ts と同じく、画面を消す CSI 2 J が、消す行をスクロールバックへ送る設定にする。
function terminalThatKeepsErasedRows(): Terminal {
  return new Terminal({ cols: 20, rows, allowProposedApi: true, scrollOnEraseInDisplay: true });
}

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

function shownRows(view: Terminal): string[] {
  const buffer = view.buffer.active;
  return Array.from({ length: rows }, (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? "");
}

function scrollbackRows(view: Terminal): string[] {
  const buffer = view.buffer.active;
  return Array.from({ length: buffer.baseY }, (_, row) => buffer.getLine(row)?.translateToString(true) ?? "");
}

const everyRowWritten = "\x1b[1;1Hone\x1b[2;1Htwo\x1b[3;1Hthree\x1b[4;1Hfour\x1b[5;1Hfive\x1b[6;1Hsix";
const blankScreen = Array.from({ length: rows }, () => "");

describe("attachEraseInPlace", () => {
  test.each([
    ["画面の途中だけ", "\x1b[2;3r"],
    ["一番下の行を除いた範囲", "\x1b[1;5r"],
  ])("スクロールする範囲を%sに狭めていても、画面を消すとすべての行が消える", async (_, region) => {
    const view = terminalThatKeepsErasedRows();
    const erasing = attachEraseInPlace(view);

    await write(view, `${everyRowWritten}${region}\x1b[2J`);

    expect(shownRows(view)).toEqual(blankScreen);
    erasing.dispose();
    view.dispose();
  });

  test("保護した字を残す消去（CSI ? 2 J）は、保護した字を元の位置に残す", async () => {
    const view = terminalThatKeepsErasedRows();
    const erasing = attachEraseInPlace(view);

    await write(view, '\x1b[1"q\x1b[3;1Hkept\x1b[0"q\x1b[3;6Herased\x1b[5;1Herased\x1b[?2J');

    expect(shownRows(view)).toEqual(["", "", "kept", "", "", ""]);
    erasing.dispose();
    view.dispose();
  });

  test("範囲を狭めていないときに画面を消すと、消した行はスクロールバックに残る", async () => {
    const view = terminalThatKeepsErasedRows();
    const erasing = attachEraseInPlace(view);

    // その場で消したあとも、範囲を戻せば、また残す。
    await write(view, "\x1b[2;3r\x1b[2J\x1b[r");
    await write(view, `${everyRowWritten}\x1b[H\x1b[2J`);

    expect(shownRows(view)).toEqual(blankScreen);
    expect(scrollbackRows(view)).toEqual(["one", "two", "three", "four", "five", "six"]);
    erasing.dispose();
    view.dispose();
  });

  // これが落ちたら、xterm.js が自分で直している。attachEraseInPlace とこのファイルは消してよい。
  test("xterm.js だけでは、狭めた範囲の外の行が残り、保護した字が消える", async () => {
    const view = terminalThatKeepsErasedRows();

    await write(view, `${everyRowWritten}\x1b[2;3r\x1b[2J`);
    expect(shownRows(view)).toEqual(["one", "", "", "four", "five", "six"]);

    await write(view, '\x1b[r\x1bc\x1b[1"q\x1b[3;1Hkept\x1b[0"q\x1b[?2J');
    expect(shownRows(view)).toEqual(blankScreen);
    view.dispose();
  });
});
