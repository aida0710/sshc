import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { en } from "../i18n/messages";
import type { Translate } from "../i18n/context";
import { useTerminalNotifications } from "./useTerminalNotifications";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";

const initial: TerminalSession = {
  id: "one", kind: "ssh", workspaceId: "default", alias: "orchid", title: "API認証の修正",
  startedAt: "2026-08-29T01:00:00Z", state: "connected", problem: "",
  presentation: { displayTitle: "API認証の修正", titleSource: "terminal", titlePinned: false },
  notificationVersion: 0,
};
const translate = ((key) => en[key]) as Translate;

// jsdom never gives the document focus; a person looking at sshc does.
beforeEach(() => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useTerminalNotifications", () => {
  it("marks only a new notification unread and clears it when that pane is focused", async () => {
    const open = vi.fn();
    const { result, rerender } = renderHook(
      ({ current, active }: { current: TerminalSession[]; active: string | null }) =>
        useTerminalNotifications(current, { activeSessionId: active, t: translate, onOpenSession: open }),
      { initialProps: { current: [initial], active: null as string | null } },
    );

    rerender({ current: [{ ...initial, presentation: { ...initial.presentation!, displayTitle: "renamed" } }], active: null });
    expect(result.current.size).toBe(0);

    rerender({
      current: [{ ...initial, notificationVersion: 1, lastNotification: { title: "", body: "done", occurredAt: "" } }],
      active: null,
    });
    await waitFor(() => expect(result.current.has("one")).toBe(true));

    rerender({ current: [initial], active: "one" });
    await waitFor(() => expect(result.current.has("one")).toBe(false));
  });

  it("counts a session marked unread by hand as unread, without its last notification's sound", () => {
    const { result } = renderHook(() => useTerminalNotifications([{ ...initial, markedUnread: true }], {
      activeSessionId: "one", t: translate, onOpenSession: vi.fn(),
    }));

    expect(result.current.has("one")).toBe(true);
  });

  describe("in the Android app", () => {
    afterEach(() => {
      delete window.sshcAndroid;
    });

    it("opens the session of a notification tapped before the session list loaded", async () => {
      let pending = "sshc-terminal-one";
      window.sshcAndroid = fakeAndroidBridge({
        takeOpenedNotification: () => { const tag = pending; pending = ""; return tag; },
      });
      const open = vi.fn();
      const { rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, t: translate, onOpenSession: open }),
        { initialProps: { current: [] as TerminalSession[] } },
      );
      expect(open).not.toHaveBeenCalled();

      rerender({ current: [initial] });
      await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith("one"));
      rerender({ current: [{ ...initial }] });
      expect(open).toHaveBeenCalledOnce();
    });
  });

  describe("while the person is away", () => {
    afterEach(() => {
      delete window.sshcAndroid;
    });

    const notified = (version: number): TerminalSession => ({
      ...initial, notificationVersion: version, lastNotification: { title: "Claude Code", body: "waiting", occurredAt: "" },
    });

    it("notifies about the session in view when another window has the focus", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const { result, rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: "one", t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [initial] } },
      );

      rerender({ current: [notified(1)] });

      await waitFor(() => expect(result.current.has("one")).toBe(true));
      expect(bridge.showNotification).toHaveBeenCalledWith("sshc-terminal-one", expect.any(String), expect.stringContaining("waiting"));
    });

    it("takes the notification back once the session is seen", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const { rerender } = renderHook(
        ({ current, active }: { current: TerminalSession[]; active: string | null }) =>
          useTerminalNotifications(current, { activeSessionId: active, t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [initial], active: null as string | null } },
      );
      rerender({ current: [notified(1)], active: null });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());
      expect(bridge.cancelNotification).not.toHaveBeenCalled();

      focused.mockReturnValue(true);
      rerender({ current: [notified(1)], active: "one" });

      await waitFor(() => expect(bridge.cancelNotification).toHaveBeenCalledWith("sshc-terminal-one"));
    });

    it("neither marks, sounds nor notifies about a muted session, and takes its notification back when it is muted", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const { result, rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [initial] } },
      );
      rerender({ current: [notified(1)] });
      await waitFor(() => expect(result.current.has("one")).toBe(true));

      rerender({ current: [{ ...notified(1), muted: true }] });
      await waitFor(() => expect(result.current.has("one")).toBe(false));
      expect(bridge.cancelNotification).toHaveBeenCalledWith("sshc-terminal-one");

      rerender({ current: [{ ...notified(2), muted: true }] });
      expect(bridge.showNotification).toHaveBeenCalledOnce();
      expect(result.current.has("one")).toBe(false);
    });

    // 同じセッションの通知は同じ tag で出るので、OS の通知センターでは新しい通知が古い通知を置き換える。
    it("sends a newer notification of the same session under the same tag so that it replaces the older one", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const { rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [initial] } },
      );
      rerender({ current: [notified(1)] });
      rerender({ current: [notified(2)] });

      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalledTimes(2));
      expect(vi.mocked(bridge.showNotification).mock.calls.map(([tag]) => tag)).toEqual(["sshc-terminal-one", "sshc-terminal-one"]);
    });

    it("takes the notification back once the program starts working again", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const done = { state: "done", version: 4, changedAt: "2026-12-08T09:00:00Z" } as const;
      const { rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [{ ...initial, mainProgramStatus: done }] as TerminalSession[] } },
      );
      rerender({ current: [{ ...notified(1), mainProgramStatus: done }] });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());
      // サブエージェントだけが動いても、親の記録は変わらないので取り下げない。
      rerender({ current: [{ ...notified(1), mainProgramStatus: done, programStatus: { state: "working", version: 5, changedAt: "2026-12-08T09:00:00Z" } }] });
      expect(bridge.cancelNotification).not.toHaveBeenCalled();

      rerender({ current: [{ ...notified(1), mainProgramStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" } }] });

      expect(bridge.cancelNotification).toHaveBeenCalledExactlyOnceWith("sshc-terminal-one");
    });

    it("keeps a notification that came while the program works when the program only reports its work again", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const working = (version: number) => ({ state: "working", message: `step ${version}`, version, changedAt: "2026-12-08T09:00:00Z" }) as const;
      const { rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [{ ...initial, mainProgramStatus: working(1) }] as TerminalSession[] } },
      );
      rerender({ current: [{ ...notified(1), mainProgramStatus: working(1) }] });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());

      rerender({ current: [{ ...notified(1), mainProgramStatus: working(2) }] });

      expect(bridge.cancelNotification).not.toHaveBeenCalled();
    });

    it("takes back the notifications of a session that was closed", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const { rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, t: translate, onOpenSession: vi.fn() }),
        { initialProps: { current: [initial] } },
      );
      rerender({ current: [notified(1)] });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());

      rerender({ current: [] });

      await waitFor(() => expect(bridge.cancelNotification).toHaveBeenCalledWith("sshc-terminal-one"));
    });
  });
});
