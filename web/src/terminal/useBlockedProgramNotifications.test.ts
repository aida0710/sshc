import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import type { AndroidBridge } from "../android/native";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { en } from "../i18n/messages";
import { installFakeBrowserNotification } from "../ui/fakeBrowserNotification";
import { playNotificationSound } from "./notificationSound";
import { useBlockedProgramNotifications } from "./useBlockedProgramNotifications";

vi.mock("./notificationSound", () => ({ playNotificationSound: vi.fn() }));

const translate = ((key) => en[key]) as Translate;
const working: TerminalSession = {
  id: "one", kind: "ssh", workspaceId: "default", alias: "orchid", title: "Claude Code",
  startedAt: "2026-11-04T01:00:00Z", state: "connected", problem: "",
  presentation: { displayTitle: "Claude Code", titleSource: "terminal", titlePinned: false },
  programStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" },
  mainProgramStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" },
};
const waitingStatus = { state: "blocked", kind: "permission", message: "approve Bash", version: 2, changedAt: "2026-12-08T09:00:00Z" } as const;
const waiting: TerminalSession = { ...working, programStatus: waitingStatus, mainProgramStatus: waitingStatus };
// サブエージェント（子の記録）だけが待っている。親は作業を続けているが、sshc エンジンは待っている子の記録を、
// 通知が従う状態（mainProgramStatus）にも入れる。
const subagentWaitingStatus = { state: "blocked", kind: "question", message: "Which branch?", version: 3, changedAt: "2026-12-08T09:05:00Z" } as const;
const subagentWaiting: TerminalSession = { ...working, programStatus: subagentWaitingStatus, mainProgramStatus: subagentWaitingStatus };
// サブエージェントだけが失敗した。行の印は失敗を出すが、通知が従う状態は親の作業中のままである。
const subagentFailed: TerminalSession = { ...working, programStatus: { state: "error", version: 4, changedAt: "2026-12-08T09:06:00Z" } };

function renderWith(initial: TerminalSession, enabled = true, onOpenSession: (id: string) => void = vi.fn()) {
  return renderHook(
    ({ session, on }: { session: TerminalSession; on: boolean }) => useBlockedProgramNotifications([session], { enabled: on, t: translate, onOpenSession }),
    { initialProps: { session: initial, on: enabled } },
  );
}

describe("useBlockedProgramNotifications", () => {
  let bridge: AndroidBridge;

  beforeEach(() => {
    bridge = fakeAndroidBridge();
    window.sshcAndroid = bridge;
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    vi.mocked(playNotificationSound).mockClear();
  });

  afterEach(() => {
    delete window.sshcAndroid;
    vi.restoreAllMocks();
  });

  // Android のアプリでこの hook が動くのは、リモートセッションを選んでいるときだけ（App.tsx）。
  describe("in the Android app on a remote session", () => {
    // 許可待ちとターミナルのどちらのチャンネルにも出していない。
    function expectNoNotification() {
      expect(bridge.showBlockedProgramNotification).not.toHaveBeenCalled();
      expect(bridge.showNotification).not.toHaveBeenCalled();
    }

    it("notifies a person who is away on the channel for waiting programs, as the session's row says it", () => {
      const { rerender } = renderWith(working);

      rerender({ session: waiting, on: true });

      expect(bridge.showBlockedProgramNotification).toHaveBeenCalledExactlyOnceWith("sshc-terminal-one", "orchid（Claude Code）", "Needs permission · approve Bash");
      expect(bridge.showNotification).not.toHaveBeenCalled();
    });

    it("leaves the sound to that channel's Android settings", () => {
      const { rerender } = renderWith(working);

      rerender({ session: waiting, on: true });

      expect(playNotificationSound).not.toHaveBeenCalled();
    });

    it("says nothing new while the program goes on waiting", () => {
      const { rerender } = renderWith(working);
      rerender({ session: waiting, on: true });
      const reworded = { state: "blocked", message: "other words", version: 3, changedAt: "2026-12-08T09:00:00Z" } as const;
      rerender({ session: { ...waiting, programStatus: reworded, mainProgramStatus: reworded }, on: true });

      expect(bridge.showBlockedProgramNotification).toHaveBeenCalledOnce();
    });

    it("takes the notification back once the program stops waiting", () => {
      const { rerender } = renderWith(working);
      rerender({ session: waiting, on: true });
      expect(bridge.cancelNotification).not.toHaveBeenCalled();

      rerender({ session: working, on: true });

      expect(bridge.cancelNotification).toHaveBeenCalledExactlyOnceWith("sshc-terminal-one");
    });

    it("takes a program already waiting at first sight as history", () => {
      renderWith(waiting);
      expectNoNotification();
    });

    it("leaves a person looking at sshc to the session's row", () => {
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
      const { rerender } = renderWith(working);

      rerender({ session: waiting, on: true });

      expectNoNotification();
    });

    it("notifies a person who is away when a subagent waits while its parent works", () => {
      const { rerender } = renderWith(working);

      rerender({ session: subagentWaiting, on: true });

      expect(bridge.showBlockedProgramNotification).toHaveBeenCalledExactlyOnceWith("sshc-terminal-one", "orchid（Claude Code）", "Has a question · Which branch?");
    });

    it("says nothing when only a subagent fails", () => {
      const { rerender } = renderWith(working);

      rerender({ session: subagentFailed, on: true });

      expectNoNotification();
    });

    it("does nothing when another part of the app notifies", () => {
      const { rerender } = renderWith(working, false);

      rerender({ session: waiting, on: false });

      expectNoNotification();
    });
  });

  describe("in a browser", () => {
    beforeEach(() => {
      delete window.sshcAndroid;
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("shows a browser notification with the notification sound, and the notification opens the session", () => {
      const { shown } = installFakeBrowserNotification();
      const open = vi.fn();
      const { rerender } = renderWith(working, true, open);

      rerender({ session: waiting, on: true });

      expect(playNotificationSound).toHaveBeenCalledOnce();
      expect(shown).toHaveLength(1);
      expect(shown[0]?.title).toBe("orchid（Claude Code）");
      expect(shown[0]?.options.body).toContain("approve Bash");
      shown[0]?.onclick?.();
      expect(open).toHaveBeenCalledExactlyOnceWith("one");
    });

    // 「完了」は一覧の行の印だけが伝える。Esc で止めたとき（idle に戻る）、ターンの合間、サブエージェントだけが
    // 終わったときも、音も通知も出さない。
    it("neither sounds nor notifies when the program finishes, is stopped with Esc, or only a subagent finishes", () => {
      const { shown } = installFakeBrowserNotification();
      const { rerender } = renderWith(working);

      const done = { state: "done", message: "Docs built", version: 3, changedAt: "2026-12-08T09:00:00Z" } as const;
      rerender({ session: { ...working, programStatus: done, mainProgramStatus: done }, on: true });
      rerender({ session: { ...working, programStatus: { state: "idle", version: 4, changedAt: "2026-12-08T09:00:00Z" }, mainProgramStatus: { state: "idle", version: 4, changedAt: "2026-12-08T09:00:00Z" } }, on: true });
      rerender({ session: { ...working, programStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" }, mainProgramStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" } }, on: true });
      rerender({ session: { ...working, programStatus: { state: "done", version: 7, changedAt: "2026-12-08T09:00:00Z" }, mainProgramStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" } }, on: true });

      expect(shown).toHaveLength(0);
      expect(playNotificationSound).not.toHaveBeenCalled();
    });

    it("takes the browser notification back once the program stops waiting", () => {
      const { shown } = installFakeBrowserNotification();
      const { rerender } = renderWith(working);
      rerender({ session: waiting, on: true });

      rerender({ session: working, on: true });

      expect(shown[0]?.close).toHaveBeenCalledOnce();
    });
  });
});
