import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ConversationQuestion } from "./conversationBlocks";
import { useQuestionAnswers } from "./useQuestionAnswers";

const scope: ConversationQuestion = { text: "どこまで直しますか？", options: ["ローカルだけ", "両方"], multiSelect: false };
const checks: ConversationQuestion = { text: "どの検査を流しますか？", options: ["単体", "e2e", "lint"], multiSelect: true };

// questionScreen は、Claude Code が問いを出している画面である。
const questionScreen = "どこまで直しますか？\n❯ 1. ローカルだけ\n  2. 両方\nEnter to select · Tab/Arrow keys to navigate · Esc to cancel";

// screenStandIn は、送ったキーを覚え、redraw を呼ぶと「描き直した」ことにするターミナルである。描き直した画面が
// 待つ側の条件に合わなければ、待ちの上限まで合う描き直しが来なかったことにする。
function screenStandIn() {
  const sent: string[] = [];
  let shown = questionScreen;
  let settle: ((redrawn: boolean) => void) | null = null;
  let until: () => boolean = () => true;
  return {
    sent,
    screen: {
      redrawn: (_limitMs: number, condition: () => boolean) => new Promise<boolean>((resolve) => { settle = resolve; until = condition; }),
      shownText: () => shown,
    },
    sendInput: (text: string) => { sent.push(text); },
    sendKey: (key: { key?: string }) => { sent.push(key.key ?? ""); },
    redraw: async (redrawn = true) => {
      await act(async () => {
        settle?.(redrawn && until());
        await Promise.resolve();
      });
    },
    // show は、描き直しを待っていないあいだに、画面を text に替える。
    show: (text: string) => { shown = text; },
    // closeQuestion は、問いを閉じ、Claude Code の入力欄だけの画面にする。
    closeQuestion: () => { shown = "────\n❯ \n────"; },
  };
}

function renderAnswers(terminal: ReturnType<typeof screenStandIn>) {
  const onStuck = vi.fn();
  const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck }));
  return { answers: () => result.current, onStuck };
}

describe("useQuestionAnswers", () => {
  it("キーを1つ送るたびに、描き直しを待ってから次を送る", async () => {
    const terminal = screenStandIn();
    const { answers, onStuck } = renderAnswers(terminal);
    act(() => answers().choose("t1", [[1], [0, 2]]));
    act(() => { void answers().send("t1", [scope, checks]); });
    expect(terminal.sent).toEqual(["2"]);
    expect(answers().draftOf("t1").state).toBe("sending");
    await terminal.redraw();
    expect(terminal.sent).toEqual(["2", "1"]);
    await terminal.redraw();
    await terminal.redraw();
    await terminal.redraw();
    expect(terminal.sent).toEqual(["2", "1", "3", "ArrowRight", "Enter"]);
    expect(answers().draftOf("t1").state).toBe("sent");
    expect(onStuck).not.toHaveBeenCalled();
  });

  it("途中で描き直しが来なければ、続きを送らずに知らせ、選んだ答えは残すが、送り直させない", async () => {
    const terminal = screenStandIn();
    const { answers, onStuck } = renderAnswers(terminal);
    act(() => answers().choose("t1", [[1], [0]]));
    act(() => { void answers().send("t1", [scope, checks]); });
    await terminal.redraw(false);
    expect(terminal.sent).toEqual(["2"]);
    expect(onStuck).toHaveBeenCalledOnce();
    expect(answers().draftOf("t1")).toMatchObject({ chosen: [[1], [0]], state: "sent" });
    // 始めから送り直すと、もう答えた問いの選択肢を選び直し、いくつも選べる問いでは外してしまう。
    await act(async () => { await answers().send("t1", [scope, checks]); });
    expect(terminal.sent).toEqual(["2"]);
  });

  it("問いが画面から消えたら、残りの答えのキーを送らずに知らせる", async () => {
    const terminal = screenStandIn();
    const { answers, onStuck } = renderAnswers(terminal);
    act(() => answers().choose("t1", [[1], [0]]));
    act(() => { void answers().send("t1", [scope, checks]); });
    expect(terminal.sent).toEqual(["2"]);
    // ほかのクライアントで問いを取り消した。残りのキーを送ると、入力欄への発言や、次に出た確認への答えになる。
    terminal.closeQuestion();
    await terminal.redraw();
    expect(terminal.sent).toEqual(["2"]);
    expect(onStuck).toHaveBeenCalledOnce();
  });

  it("問いが画面に無ければ、キーを1つも送らず、選んだ答えを残して、もう1度送れるようにする", async () => {
    const terminal = screenStandIn();
    const { answers, onStuck } = renderAnswers(terminal);
    terminal.closeQuestion();
    act(() => answers().choose("t1", [[1]]));
    await act(async () => { await answers().send("t1", [scope]); });
    expect(terminal.sent).toEqual([]);
    expect(onStuck).toHaveBeenCalledOnce();
    expect(answers().draftOf("t1")).toMatchObject({ chosen: [[1]], state: "choosing" });
  });

  it("ターミナルで次の問いへ進めてあれば、キーを1つも送らず、選んだ答えを残して知らせる", async () => {
    const terminal = screenStandIn();
    const { answers, onStuck } = renderAnswers(terminal);
    terminal.show(["─".repeat(60), " Ask  範囲 ✔   検査   Submit", " どの検査を流しますか？", " ❯ 1. [ ] 単体", "   2. [ ] e2e", "   3. [ ] lint", "   4. [ ] Type something else", "      Next", " esc to cancel"].join("\n"));
    act(() => answers().choose("t1", [[1], [0]]));
    await act(async () => { await answers().send("t1", [scope, checks]); });
    expect(terminal.sent).toEqual([]);
    expect(onStuck).toHaveBeenCalledOnce();
    expect(answers().draftOf("t1")).toMatchObject({ chosen: [[1], [0]], state: "choosing" });
  });

  it("次の呼び出しの問いには、前の答えを持ち越さない", () => {
    const { answers } = renderAnswers(screenStandIn());
    act(() => answers().choose("t1", [[1]]));
    expect(answers().draftOf("t2")).toEqual({ chosen: [], state: "choosing" });
  });

  it("送っているあいだは、重ねて送らない", () => {
    const terminal = screenStandIn();
    const { answers } = renderAnswers(terminal);
    act(() => answers().choose("t1", [[0]]));
    act(() => { void answers().send("t1", [checks]); });
    act(() => { void answers().send("t1", [checks]); });
    expect(terminal.sent).toEqual(["1"]);
  });
});
