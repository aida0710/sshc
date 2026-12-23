import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { useTerminalComposer } from "./useTerminalComposer";

const session: TerminalSession = { id: "s1", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-12-23T09:00:00Z", state: "connected", problem: "" };

function openComposer({ sessionId = "s1", runTarget = null as string | null, bracketed = true } = {}) {
  const confirmPaste = vi.fn();
  const rendered = renderHook(() => useTerminalComposer({
    session: { ...session, id: sessionId }, runTarget, link: { phase: "live" }, reconnect: null, bracketedPaste: () => bracketed,
    sendInput: vi.fn(), sendPaste: vi.fn(), confirmPaste, notice: vi.fn(),
  }));
  return { ...rendered, confirmPaste };
}

it("書きかけの文は、ほかのセッションを見て戻っても残っている", () => {
  const first = openComposer();
  act(() => first.result.current.setText("テストを足して"));
  first.unmount();
  expect(openComposer({ sessionId: "s2" }).result.current.text).toBe("");
  expect(openComposer({ runTarget: "mirage" }).result.current.text).toBe("");

  expect(openComposer().result.current.text).toBe("テストを足して");
});

it("送った文は、もう一度開いても出ない", () => {
  const first = openComposer();
  act(() => first.result.current.setText("テストを足して"));
  act(() => first.result.current.submit());
  first.unmount();

  expect(openComposer().result.current.text).toBe("");
});

it("パスワードの問いに打った答えは、残さない", () => {
  const first = openComposer();
  act(() => first.result.current.setCursorAtSecretPrompt(true));
  act(() => first.result.current.setSecret("hunter2-example"));
  expect(first.result.current.secret).toBe("hunter2-example");

  expect(JSON.stringify({ ...sessionStorage })).not.toContain("hunter2");
});
