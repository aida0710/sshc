import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ConversationQuestion } from "./questionAnswerSteps";
import { useQuestionAnswers } from "./useQuestionAnswers";

const scope: ConversationQuestion = { text: "どこまで直しますか？", options: ["ローカルだけ", "両方"], multiSelect: false };
const checks: ConversationQuestion = { text: "どの検査を流しますか？", options: ["単体", "e2e", "lint"], multiSelect: true };

// screenStandIn は、送ったキーを覚え、redraw を呼ぶと「描き直した」ことにするターミナルである。
function screenStandIn() {
  const sent: string[] = [];
  let settle: ((redrawn: boolean) => void) | null = null;
  return {
    sent,
    screen: { redrawn: () => new Promise<boolean>((resolve) => { settle = resolve; }), shownText: () => "" },
    sendInput: (text: string) => { sent.push(text); },
    sendKey: (key: { key?: string }) => { sent.push(key.key ?? ""); },
    redraw: async (redrawn = true) => {
      await act(async () => {
        settle?.(redrawn);
        await Promise.resolve();
      });
    },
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

  it("送っているあいだは、重ねて送らない", async () => {
    const terminal = screenStandIn();
    const { result } = renderHook(() => useQuestionAnswers({ screen: terminal.screen, sendInput: terminal.sendInput, sendKey: terminal.sendKey, onStuck: vi.fn() }));
    act(() => { void result.current.answer([checks], [[0]]); });
    act(() => { void result.current.answer([checks], [[0]]); });
    expect(terminal.sent).toEqual(["1"]);
  });
});
