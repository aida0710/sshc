import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { attachTerminalCapabilityReport } from "./terminalCapabilityReport";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const notFound = "\u001bP0+r\u001b\\";

function harness() {
  const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  const state = { replaying: false };
  const replies: string[] = [];
  const report = attachTerminalCapabilityReport(view, { replaying: () => state.replaying, reply: (sequence) => replies.push(sequence) });
  cleanups.push(() => {
    report.dispose();
    view.dispose();
  });
  const ask = (names: string) => new Promise<void>((resolve) => view.write(`\u001bP+q${names}\u001b\\`, resolve));
  return { state, replies, ask };
}

describe("ターミナルの機能の問い合わせ（XTGETTCAP）", () => {
  it("neovim が尋ねる 24ビット色の名前（Tc、RGB、setrgbf、setrgbb）に、1つずつ「ある」と答える", async () => {
    const { ask, replies } = harness();
    await ask("5463;524742;73657472676266;73657472676262");
    expect(replies.map((reply) => reply.replace(/=.*/, "="))).toEqual([
      "\u001bP1+r5463\u001b\\", "\u001bP1+r524742\u001b\\", "\u001bP1+r73657472676266=", "\u001bP1+r73657472676262=",
    ]);
  });

  it("色の数（Co）と種別（TN）を、16進の値で返す", async () => {
    const { ask, replies } = harness();
    await ask("436F;544e");
    expect(replies).toEqual(["\u001bP1+r436f=323536\u001b\\", "\u001bP1+r544e=787465726d2d323536636f6c6f72\u001b\\"]);
  });

  it("知らない名前、クリップボードへの書き込み（Ms）、16進でない名前には「無い」と答え、送られた文字を返さない", async () => {
    const { ask, replies } = harness();
    await ask("6b75;4d73;rm -rf");
    expect(replies).toEqual([notFound, notFound, notFound]);
  });

  it("名前をいくつ並べても、答えは64個までにする", async () => {
    const { ask, replies } = harness();
    await ask(Array.from({ length: 1000 }, () => "5463").join(";"));
    expect(replies).toHaveLength(64);
  });

  it("流し直している履歴の問い合わせには答えない", async () => {
    const { ask, replies, state } = harness();
    state.replaying = true;
    await ask("5463");
    expect(replies).toEqual([]);
  });
});
