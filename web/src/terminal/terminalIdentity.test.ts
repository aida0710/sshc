import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { attachTerminalIdentity, storedTerminalIdentity, terminalIdentityOf, type TerminalIdentity } from "./terminalIdentity";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const question = "\u001b[>0q";

function harness(identity: TerminalIdentity) {
  const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  const state = { identity, replaying: false };
  const replies: string[] = [];
  const answers = attachTerminalIdentity(view, {
    identity: () => state.identity,
    replaying: () => state.replaying,
    reply: (sequence) => replies.push(sequence),
  });
  view.onData((data) => replies.push(data));
  cleanups.push(() => {
    answers.dispose();
    view.dispose();
  });
  const write = (data: string) => new Promise<void>((resolve) => view.write(data, resolve));
  return { state, replies, write };
}

describe("中のプログラムに伝えるターミナルの名前", () => {
  it("選んでいなければ、xterm.js が自分の名前で答える", async () => {
    const { replies, write } = harness("sshc");
    await write(question);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatch(/^\u001bP>\|xterm\.js\(/);
  });

  it("選んだ名前とバージョンで1回だけ答え、選び直すと次の問い合わせから変わる", async () => {
    const { replies, state, write } = harness("kitty");
    await write(question);
    state.identity = "ghostty";
    await write("\u001b[>q");
    expect(replies).toEqual([expect.stringMatching(/^\u001bP>\|kitty\([\d.]+\)\u001b\\$/), expect.stringMatching(/^\u001bP>\|ghostty [\d.]+\u001b\\$/)]);
  });

  it("流し直している履歴の問い合わせには答えない", async () => {
    const { replies, state, write } = harness("iterm2");
    state.replaying = true;
    await write(question);
    expect(replies).toEqual([]);
  });

  it("既定の名前は設定に書かず、選んだ名前だけを書く", () => {
    expect(storedTerminalIdentity("sshc")).toEqual({});
    expect(terminalIdentityOf({})).toBe("sshc");
    expect(terminalIdentityOf(storedTerminalIdentity("iterm2"))).toBe("iterm2");
  });
});
