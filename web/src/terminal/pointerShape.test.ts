import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import leftoverModeReset from "../../../internal/terminal/testdata/leftover-mode-reset.json";
import { attachPointerShape } from "./pointerShape";

const cleanups: (() => void)[] = [];
// jsdom には、xterm.js が画面の密度を読む matchMedia が無い。
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
});

function harness() {
  const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  const container = document.body.appendChild(document.createElement("div"));
  view.open(container);
  const state = { replaying: false };
  const replies: string[] = [];
  const pointer = attachPointerShape(view, { replaying: () => state.replaying, reply: (sequence) => replies.push(sequence) });
  cleanups.push(() => {
    pointer.dispose();
    view.dispose();
    container.remove();
  });
  const write = (data: string) => new Promise<void>((resolve) => view.write(data, resolve));
  const osc22 = (body: string) => write(`\u001b]22;${body}\u001b\\`);
  return { state, replies, write, osc22, shape: () => view.element!.style.cursor };
}

describe("OSC 22（マウスポインターの形）", () => {
  it("プログラムが選んだ形にし、空の名前で元の形に戻す", async () => {
    const { osc22, shape } = harness();
    await osc22("pointer");
    expect(shape()).toBe("pointer");
    await osc22("=ew-resize");
    expect(shape()).toBe("ew-resize");
    await osc22("");
    expect(shape()).toBe("");
  });

  it("xterm が使う X11 の名前でも、同じ意味の形にする", async () => {
    const { osc22, shape } = harness();
    await osc22("hand2");
    expect(shape()).toBe("pointer");
  });

  it("知らない名前では形を変えず、CSS に渡さない", async () => {
    const { osc22, shape } = harness();
    await osc22("help");
    await osc22("url(https://example.com/x.png), auto");
    await osc22("none");
    expect(shape()).toBe("help");
  });

  it("形を積むと最後の名前の形になり、降ろすと1つ前に戻る", async () => {
    const { osc22, shape } = harness();
    await osc22("text");
    await osc22(">wait,no-such-name,crosshair");
    expect(shape()).toBe("crosshair");
    await osc22("<");
    expect(shape()).toBe("wait");
    await osc22("<");
    await osc22("<");
    await osc22("<");
    expect(shape()).toBe("");
  });

  it("代替画面の形は通常の画面と別で、抜けると通常の画面の形に戻る", async () => {
    const { osc22, write, shape } = harness();
    await osc22("help");
    await write("\u001b[?1049h");
    expect(shape()).toBe("");
    await osc22("grab");
    expect(shape()).toBe("grab");
    await write("\u001b[?1049l");
    expect(shape()).toBe("help");
  });

  it.each([
    ["RIS", "\u001bc"],
    ["DECSTR", "\u001b[!p"],
    ["終わったプログラムのあとにエンジンが足す列", leftoverModeReset.sequence],
  ])("%s で、両方の画面の形を元に戻す", async (_, sequence) => {
    const { osc22, write, shape } = harness();
    await osc22("help");
    await write("\u001b[?1049h");
    await osc22("grab");
    await write(sequence);
    expect(shape()).toBe("");
    await write("\u001b[?1049l");
    expect(shape()).toBe("");
  });

  it("対応している形と今の形を答える", async () => {
    const { osc22, replies } = harness();
    await osc22("?pointer,crosshair,no-such-name,wait");
    await osc22("?__current__");
    await osc22("move");
    await osc22("?__current__,__default__,__grabbed__");
    expect(replies).toEqual(["\u001b]22;1,1,0,1\u001b\\", "\u001b]22;0\u001b\\", "\u001b]22;move,text,default\u001b\\"]);
  });

  it("流し直している履歴では、形は変えるが問い合わせには答えない", async () => {
    const { osc22, replies, shape, state } = harness();
    state.replaying = true;
    await osc22("pointer");
    await osc22("?__current__");
    expect(shape()).toBe("pointer");
    expect(replies).toEqual([]);
  });
});
