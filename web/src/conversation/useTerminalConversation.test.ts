import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalComposerState } from "../terminal/useTerminalComposer";
import type { ScreenCell } from "./terminalScreen";
import { useTerminalConversation } from "./useTerminalConversation";

// inputBoxRows は、Claude Code の入力欄（線2本に挟まれた行）の画面を、マスの並びにする。字はどれも薄くない。
function inputBoxRows(input: string): ScreenCell[][] {
  const cells = (text: string) => [...text].map((character) => ({ text: character, dim: false }));
  return [cells("─".repeat(20)), cells(`❯ ${input}`), cells("─".repeat(20))];
}

function renderConversation(terminalInput: string, chatText = "テストを足して") {
  const sent: string[] = [];
  const notices: string[] = [];
  const submit = vi.fn();
  const composer = { text: chatText, sendable: true, submit } as unknown as TerminalComposerState;
  const session = { id: "s1", kind: "ssh", state: "connected" } as TerminalSession;
  const api = {
    terminalSessionConversation: () => Promise.resolve(null),
    terminalSessionConversationImage: () => Promise.reject(new Error("unused")),
    attachTerminalSessionConversationImage: () => Promise.reject(new Error("unused")),
  };
  // 会話の知らせは届かないことにする。画面と知らせは、描画のたびに作り直さない。
  const conversationNotices = { watch: () => () => undefined };
  const screen = {
    redrawn: () => Promise.resolve(true),
    watchRedraws: () => () => undefined,
    shownText: () => "",
    shownCells: () => inputBoxRows(terminalInput),
    columns: () => 80,
  };
  const { result } = renderHook(() => useTerminalConversation({
    api,
    session,
    shown: true,
    splitFits: true,
    chosenView: "conversation",
    composer,
    screen,
    conversationNotices,
    sendInput: (text) => { sent.push(text); },
    sendPaste: (text) => { sent.push(`paste:${text}`); },
    sendKey: () => {},
    notice: (message) => { notices.push(message); },
  }));
  return { actions: () => result.current.actions, sent, notices, submit };
}

describe("useTerminalConversation", () => {
  it("ターミナルの入力欄が空なら、チャットの文を送る", async () => {
    const chat = renderConversation("");
    await act(async () => chat.actions().submit());
    expect(chat.submit).toHaveBeenCalledExactlyOnceWith("テストを足して");
    expect(chat.notices).toEqual([]);
  });

  it("最後の語が @ファイル の文は、空白を足してファイルの候補を閉じてから送る", async () => {
    const chat = renderConversation("", "まとめて @README.md");
    await act(async () => chat.actions().submit());
    expect(chat.submit).toHaveBeenCalledExactlyOnceWith("まとめて @README.md ");
  });

  it("ターミナルの入力欄に打ちかけの文があると、チャットの文を送らずに知らせる", async () => {
    const chat = renderConversation("half typed");
    await act(async () => chat.actions().submit());
    expect(chat.submit).not.toHaveBeenCalled();
    expect(chat.notices).toHaveLength(1);
  });

  it("ターミナルの入力欄に打ちかけの文があると、スラッシュコマンドも送らない", () => {
    const chat = renderConversation("half typed");
    act(() => chat.actions().sendCommand("/compact", { opensMenu: false }));
    expect(chat.sent).toEqual([]);
    expect(chat.notices).toHaveLength(1);
  });
});
