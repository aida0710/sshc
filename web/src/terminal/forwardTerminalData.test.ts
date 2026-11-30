import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { forwardTerminalData } from "./forwardTerminalData";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

// primaryDeviceAttributes は、プログラムがターミナルの種類を尋ねる問い合わせ（DA1）である。xterm.js は自分で答える。
const primaryDeviceAttributes = "\u001b[c";

function harness() {
  const view = new Terminal({ cols: 20, rows: 2 });
  const state = { replaying: false };
  const forwarded: string[] = [];
  const forwarding = forwardTerminalData(view, { replaying: () => state.replaying, forward: (data) => forwarded.push(data) });
  cleanups.push(() => {
    forwarding.dispose();
    view.dispose();
  });
  const write = (data: string) => new Promise<void>((resolve) => view.write(data, resolve));
  return { view, state, forwarded, write };
}

describe("forwardTerminalData", () => {
  it("sends what the user types while the history is replayed", () => {
    const { view, state, forwarded } = harness();
    state.replaying = true;

    view.input("exit 3\r", true);

    expect(forwarded).toEqual(["exit 3\r"]);
  });

  it("drops xterm.js's own answer to a question in the replayed history", async () => {
    const { state, forwarded, write } = harness();
    state.replaying = true;

    await write(primaryDeviceAttributes);

    expect(forwarded).toEqual([]);
  });

  it("sends xterm.js's answer to a question the program asks now", async () => {
    const { forwarded, write } = harness();

    await write(primaryDeviceAttributes);

    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]).toMatch(/^\u001b\[\?[\d;]*c$/);
  });

  it("does not take an answer for typing that came before it", async () => {
    const { view, state, forwarded, write } = harness();
    view.input("a", true);
    state.replaying = true;

    await write(primaryDeviceAttributes);

    expect(forwarded).toEqual(["a"]);
  });
});
