import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalComposerState } from "../terminal/useTerminalComposer";
import type { ScreenCell } from "./terminalScreen";
import { useTerminalConversation } from "./useTerminalConversation";

// inputBoxRows は、Claude Code の入力欄（線2本に挟まれた行）の画面を、マスの並びにする。字はどれも薄くない。
function inputBoxRows(input: string): ScreenCell[][] {
  const cells = (text: string) => [...text].map((character) => ({ text: character, dim: false, inverse: false }));
  return [cells("─".repeat(20)), cells(`❯ ${input}`), cells("─".repeat(20))];
}

// returnedOnStop は、止めたときに Claude Code が入力欄へ戻す文である。
function renderConversation(terminalInput: string, chatText = "テストを足して", { returnedOnStop = "", programStatus }: { returnedOnStop?: string; programStatus?: TerminalSession["programStatus"] } = {}) {
  let shownInput = terminalInput;
  const sent: string[] = [];
  const notices: string[] = [];
  const submit = vi.fn();
  const session = { id: "s1", kind: "ssh", state: "connected", programStatus } as TerminalSession;
  const api = {
    terminalSessionConversation: () => Promise.resolve(null),
    terminalSessionConversationImage: () => Promise.reject(new Error("unused")),
    attachTerminalSessionConversationImage: () => Promise.reject(new Error("unused")),
  };
  // 会話の知らせは届かないことにする。画面と知らせは、描画のたびに作り直さない。
  const conversationNotices = { watch: () => () => undefined };
  const screen = {
    // 描き直しは、キーを送ったあとに来る。
    redrawn: async (_limitMs: number, until: () => boolean) => {
      await Promise.resolve();
      return until();
    },
    watchRedraws: () => () => undefined,
    shownText: () => "",
    shownCells: () => inputBoxRows(shownInput),
    columns: () => 80,
  };
  const { result } = renderHook(() => {
    const [text, setText] = useState(chatText);
    const composer = {
      text,
      setText,
      sendable: true,
      submit: (sentText: string) => { submit(sentText); setText(""); },
    } as unknown as TerminalComposerState;
    const conversation = useTerminalConversation({
      api,
      session,
      shown: true,
      splitFits: true,
      chosenView: "conversation",
      composer,
      screen,
      conversationNotices,
      sendInput: (input) => {
        sent.push(input);
        // Ctrl+U は、入力欄の行を消す。
        if (input === "\x15") shownInput = "";
      },
      sendPaste: (pasted) => { sent.push(`paste:${pasted}`); },
      sendKey: ({ key }) => { if (key === "Escape") shownInput = returnedOnStop; },
      notice: (message) => { notices.push(message); },
    });
    return { conversation, text, setText };
  });
  return {
    actions: () => result.current.conversation.actions,
    chatText: () => result.current.text,
    typeInChat: (typed: string) => result.current.setText(typed),
    terminalInput: () => shownInput,
    sent,
    notices,
    submit,
  };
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

  it("認証が必要なあいだも、ターミナルの入力欄に打ちかけの文があると、送らずに知らせる", async () => {
    const chat = renderConversation("half typed", "続けて", { programStatus: { state: "blocked", kind: "auth", app: "claude-code", version: 1, changedAt: "2026-12-08T09:00:00Z" } });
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

  it("質問がターミナルの画面に無いときに選択肢を押すと、回答を送信できなかったと知らせ、ターミナルで回答してもらう", async () => {
    const chat = renderConversation("", "", { programStatus: { state: "blocked", kind: "question", app: "claude-code", version: 1, changedAt: "2026-12-08T09:00:00Z" } });
    await act(async () => chat.actions().chooseOption(0, "Red"));
    expect(chat.notices).toEqual(["The answer could not be sent. Answer in the terminal."]);
    expect(chat.sent).toEqual([]);
  });

  it("返事の前に止めて、送った文が Claude Code の入力欄に戻ると、チャットの入力欄へ移し、直して送れる", async () => {
    const chat = renderConversation("", "テストを足して", { returnedOnStop: "テストを足して" });
    await act(async () => chat.actions().submit());
    await act(async () => chat.actions().stop());
    expect(chat.chatText()).toBe("テストを足して");
    expect(chat.terminalInput()).toBe("");
    act(() => chat.typeInChat("テストを2件足して"));
    await act(async () => chat.actions().submit());
    expect(chat.submit).toHaveBeenLastCalledWith("テストを2件足して");
    expect(chat.notices).toEqual([]);
  });

  it("止めたときにチャットの入力欄に書きかけの文があれば、戻った文で上書きしない", async () => {
    const chat = renderConversation("", "テストを足して", { returnedOnStop: "テストを足して" });
    await act(async () => chat.actions().submit());
    act(() => chat.typeInChat("次の依頼"));
    await act(async () => chat.actions().stop());
    expect(chat.chatText()).toBe("次の依頼");
    expect(chat.terminalInput()).toBe("テストを足して");
  });
});
