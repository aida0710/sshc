import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import { composerDraftOf, keepComposerDraft } from "./composerDrafts";
import { useForgetClosedComposerDrafts } from "./useForgetClosedComposerDrafts";

const session = (id: string): TerminalSession => ({ id, kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-12-23T09:00:00Z", state: "connected", problem: "" });
type Listing = Parameters<typeof useForgetClosedComposerDrafts>[1];
const answered: Listing = { sessions: [session("s1"), session("s2")], closed: [], loaded: true, maxSessions: 50, remoteRefusal: null };

it("取り消せる時間がオフのときのように、取り消せないまま一覧から消えたセッションの文は、すぐ消す", () => {
  keepComposerDraft({ runTarget: null, sessionId: "s1" }, "閉じる");
  keepComposerDraft({ runTarget: null, sessionId: "s2" }, "開いている");
  const { rerender } = renderHook((list) => useForgetClosedComposerDrafts(null, list), { initialProps: answered });
  expect(composerDraftOf({ runTarget: null, sessionId: "s1" })).toBe("閉じる");

  rerender({ ...answered, sessions: [session("s2")] });

  expect(composerDraftOf({ runTarget: null, sessionId: "s1" })).toBe("");
  expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("開いている");
});

it.each([
  ["一覧を読んでいるあいだ", { sessions: [], closed: [], loaded: false, maxSessions: 50, remoteRefusal: null }],
  ["一覧を読めずに終わったとき", { sessions: [], closed: [], loaded: true, maxSessions: 0, remoteRefusal: null }],
  ["リモートセッションに届かないあいだ", { sessions: [], closed: [], loaded: true, maxSessions: 50, remoteRefusal: new ApiError("remote_engine_unreachable", 502, null) }],
])("%sは、書きかけの文を消さない", (_name, list) => {
  keepComposerDraft({ runTarget: "mirage", sessionId: "s1" }, "続きを打つ");

  renderHook(() => useForgetClosedComposerDrafts("mirage", list));

  expect(composerDraftOf({ runTarget: "mirage", sessionId: "s1" })).toBe("続きを打つ");
});

describe("閉じたセッションを取り消せるあいだ", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const undoMilliseconds = 30_000;
  const pelican = { runTarget: "pelican", sessionId: "s1" };

  // closeWithUndo は、pelican の s1 に文を打ち、取り消せる形で閉じた一覧を受け取ったところまで進める。
  function closeWithUndo() {
    const open: Listing = { ...answered, sessions: [session("s1")] };
    const closed: Listing = { ...answered, sessions: [], closed: [{ id: "s1", title: "zsh", undoUntil: Date.now() + undoMilliseconds }] };
    keepComposerDraft(pelican, "続きを打つ");
    const shown: { runTarget: string | null; list: Listing } = { runTarget: "pelican", list: open };
    const hook = renderHook(({ runTarget, list }) => useForgetClosedComposerDrafts(runTarget, list), { initialProps: shown });
    hook.rerender({ runTarget: "pelican", list: closed });
    return { ...hook, open };
  }

  it("文を残し、戻したら、取り消せた時間を過ぎても続きから打てる", () => {
    const { rerender, open } = closeWithUndo();
    vi.advanceTimersByTime(undoMilliseconds - 1);
    expect(composerDraftOf(pelican)).toBe("続きを打つ");

    rerender({ runTarget: "pelican", list: open });
    vi.advanceTimersByTime(undoMilliseconds);

    expect(composerDraftOf(pelican)).toBe("続きを打つ");
  });

  it("一覧を読み直せなくても、時間が過ぎたら文を消す", () => {
    closeWithUndo();

    vi.advanceTimersByTime(undoMilliseconds);

    expect(composerDraftOf(pelican)).toBe("");
  });

  it("別のsshcエンジンを選んだあとでも、時間が過ぎたら文を消す", () => {
    const { rerender } = closeWithUndo();
    rerender({ runTarget: null, list: { ...answered, sessions: [], loaded: false } });
    expect(composerDraftOf(pelican)).toBe("続きを打つ");

    vi.advanceTimersByTime(undoMilliseconds);

    expect(composerDraftOf(pelican)).toBe("");
  });

  it("ページを読み込み直したあとでも、時間が過ぎたら文を消す", () => {
    const { unmount } = closeWithUndo();
    unmount();
    renderHook(() => useForgetClosedComposerDrafts(null, { ...answered, sessions: [], loaded: false }));
    expect(composerDraftOf(pelican)).toBe("続きを打つ");

    vi.advanceTimersByTime(undoMilliseconds);

    expect(composerDraftOf(pelican)).toBe("");
  });
});
