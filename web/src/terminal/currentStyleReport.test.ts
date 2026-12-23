import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { attachCurrentStyleReport } from "./currentStyleReport";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const question = "\u001bP$qm\u001b\\";

function harness() {
  const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  const state = { replaying: false };
  const replies: string[] = [];
  const report = attachCurrentStyleReport(view, { replaying: () => state.replaying, reply: (sequence) => replies.push(sequence) });
  view.onData((data) => replies.push(data));
  cleanups.push(() => {
    report.dispose();
    view.dispose();
  });
  const write = (data: string) => new Promise<void>((resolve) => view.write(data, resolve));
  // styleAfter は、属性を戻してから sgr を書いたあとの答えである。
  const styleAfter = async (sgr: string) => {
    replies.length = 0;
    await write(`\u001b[0m${sgr}${question}`);
    return replies.join("").replace(/^\u001bP1\$r(.*)m\u001b\\$/, "$1");
  };
  return { state, replies, write, styleAfter };
}

describe("今の文字の属性の問い合わせ（DECRQSS の m）", () => {
  it("neovim が 24ビット色を確かめる問い合わせに、設定した色を返す", async () => {
    const { styleAfter } = harness();
    expect(await styleAfter("\u001b[48;2;1;2;3m")).toBe("0;48:2::1:2:3");
  });

  it.each([
    ["属性なし", "", "0"],
    ["太字・薄い字・斜体・点滅・反転・見えない字・打ち消し・上線", "\u001b[1;2;3;5;7;8;9;53m", "0;1;2;3;5;7;8;9;53"],
    ["1本の下線", "\u001b[4m", "0;4"],
    ["波の下線", "\u001b[4:3m", "0;4:3"],
    ["16色", "\u001b[31;104m", "0;31;104"],
    ["256色", "\u001b[38;5;200;48;5;17m", "0;38:5:200;48:5:17"],
    ["24ビット色の文字", "\u001b[38;2;255;0;128m", "0;38:2::255:0:128"],
  ])("%s を返す", async (_, sgr, expected) => {
    const { styleAfter } = harness();
    expect(await styleAfter(sgr)).toBe(expected);
  });

  it("返した引数をそのまま送ると、同じ属性になる", async () => {
    const { styleAfter } = harness();
    const style = await styleAfter("\u001b[1;4:3;38;2;9;8;7;48;5;99m");
    expect(await styleAfter(`\u001b[${style}m`)).toBe(style);
  });

  it("ほかの設定の問い合わせには xterm.js が答える", async () => {
    const { replies, write } = harness();
    await write("\u001bP$q q\u001b\\\u001bP$qr\u001b\\");
    expect(replies).toEqual(["\u001bP1$r2 q\u001b\\", "\u001bP1$r1;4r\u001b\\"]);
  });

  it("流し直している履歴の問い合わせには答えない", async () => {
    const { replies, state, write } = harness();
    state.replaying = true;
    await write(question);
    expect(replies).toEqual([]);
  });
});
