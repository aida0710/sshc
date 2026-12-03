import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ConversationQuestion } from "./questionAnswerSteps";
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
    // closeQuestion は、問いを閉じ、Claude Code の入力欄だけの画面にする。
    closeQuestion: () => { shown = "────\n❯ \n────"; },
  };
}

describe("useQuestionAnswers", () => {
  it("キーを1つ送るたびに、描き直しを待ってから次を送る", async () => {
    const terminal = screenStandIn();
    const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck: vi.fn() }));
    act(() => { void result.current.answer([scope, checks], [[1], [0, 2]]); });
    expect(terminal.sent).toEqual(["2"]);
    expect(result.current.sending).toBe(true);
    await terminal.redraw();
    expect(terminal.sent).toEqual(["2", "1"]);
    await terminal.redraw();
    await terminal.redraw();
    await terminal.redraw();
    expect(terminal.sent).toEqual(["2", "1", "3", "ArrowRight", "Enter"]);
    expect(result.current.sending).toBe(false);
  });

  it("描き直しが来なければ、続きを送らずに知らせる", async () => {
    const terminal = screenStandIn();
    const onStuck = vi.fn();
    const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck }));
    act(() => { void result.current.answer([scope, checks], [[1], [0]]); });
    await terminal.redraw(false);
    expect(terminal.sent).toEqual(["2"]);
    expect(onStuck).toHaveBeenCalledOnce();
    expect(result.current.sending).toBe(false);
  });

  it("問いが画面から消えたら、残りの答えのキーを送らずに知らせる", async () => {
    const terminal = screenStandIn();
    const onStuck = vi.fn();
    const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck }));
    act(() => { void result.current.answer([scope, checks], [[1], [0]]); });
    expect(terminal.sent).toEqual(["2"]);
    // ほかのクライアントで問いを取り消した。残りのキーを送ると、入力欄への発言や、次に出た確認への答えになる。
    terminal.closeQuestion();
    await terminal.redraw();
    expect(terminal.sent).toEqual(["2"]);
    expect(onStuck).toHaveBeenCalledOnce();
    expect(result.current.sending).toBe(false);
  });

  it("問いが画面に無ければ、1つ目のキーも送らない", async () => {
    const terminal = screenStandIn();
    const onStuck = vi.fn();
    const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck }));
    terminal.closeQuestion();
    await act(async () => { await result.current.answer([scope], [[1]]); });
    expect(terminal.sent).toEqual([]);
    expect(onStuck).toHaveBeenCalledOnce();
  });

  it("送っているあいだは、重ねて送らない", async () => {
    const terminal = screenStandIn();
    const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck: vi.fn() }));
    act(() => { void result.current.answer([checks], [[0]]); });
    act(() => { void result.current.answer([checks], [[0]]); });
    expect(terminal.sent).toEqual(["1"]);
  });
});
