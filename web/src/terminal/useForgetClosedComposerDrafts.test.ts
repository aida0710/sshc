import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import { composerDraftOf, keepComposerDraft } from "./composerDrafts";
import { useForgetClosedComposerDrafts } from "./useForgetClosedComposerDrafts";

const session = (id: string): TerminalSession => ({ id, kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-12-23T09:00:00Z", state: "connected", problem: "" });
const answered = { sessions: [session("s1"), session("s2")], loaded: true, maxSessions: 50, remoteRefusal: null };

it("一覧から消えたセッションの、書きかけの文を消す", () => {
  keepComposerDraft({ runTarget: null, sessionId: "s1" }, "閉じる");
  keepComposerDraft({ runTarget: null, sessionId: "s2" }, "開いている");
  const { rerender } = renderHook((list) => useForgetClosedComposerDrafts(null, list), { initialProps: answered });
  expect(composerDraftOf({ runTarget: null, sessionId: "s1" })).toBe("閉じる");

  rerender({ ...answered, sessions: [session("s2")] });

  expect(composerDraftOf({ runTarget: null, sessionId: "s1" })).toBe("");
  expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("開いている");
});

it.each([
  ["一覧を読んでいるあいだ", { sessions: [], loaded: false, maxSessions: 50, remoteRefusal: null }],
  ["一覧を読めずに終わったとき", { sessions: [], loaded: true, maxSessions: 0, remoteRefusal: null }],
  ["リモートセッションに届かないあいだ", { sessions: [], loaded: true, maxSessions: 50, remoteRefusal: new ApiError("remote_engine_unreachable", 502, null) }],
])("%sは、書きかけの文を消さない", (_name, list) => {
  keepComposerDraft({ runTarget: "mirage", sessionId: "s1" }, "続きを打つ");

  renderHook(() => useForgetClosedComposerDrafts("mirage", list));

  expect(composerDraftOf({ runTarget: "mirage", sessionId: "s1" })).toBe("続きを打つ");
});
