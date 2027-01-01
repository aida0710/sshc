import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import { en } from "../i18n/messages";
import type { Translate } from "../i18n/context";
import { useTerminalSessions, type TerminalSessionsApi } from "./sessions";
import type { RunTargetSessions } from "./useOtherRunTargetSessions";
import { useTerminalNotifications } from "./useTerminalNotifications";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";

const initial: TerminalSession = {
  id: "one", kind: "ssh", workspaceId: "default", alias: "orchid", title: "API認証の修正",
  startedAt: "2026-08-29T01:00:00Z", state: "connected", problem: "",
  presentation: { displayTitle: "API認証の修正", titleSource: "terminal", titlePinned: false },
  notificationVersion: 0,
};
const translate = ((key) => en[key]) as Translate;
const noOthers: readonly RunTargetSessions[] = [];

// jsdom never gives the document focus; a person looking at sshc does.
beforeEach(() => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useTerminalNotifications", () => {
  it("marks only a new notification unread and clears it when that pane is focused", async () => {
    const { result, rerender } = renderHook(
      ({ current, active }: { current: TerminalSession[]; active: string | null }) =>
        useTerminalNotifications(current, { activeSessionId: active, listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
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

  describe("リモートセッションを切り替えたとき", () => {
    const at = (id: string, version: number): TerminalSession => ({
      ...initial, id, notificationVersion: version, lastNotification: { title: "", body: "done", occurredAt: "" },
    });
    const on = (runTarget: string | null, sessions: TerminalSession[]): RunTargetSessions => ({ runTarget, sessions, workspaces: [] });
    type Shown = { engine: string | null; current: TerminalSession[]; others: readonly RunTargetSessions[]; active?: string | null };

    function show(initialProps: Shown) {
      return renderHook(
        ({ engine, current, others, active = null }: Shown) =>
          useTerminalNotifications(current, { activeSessionId: active, listReceived: true, runTarget: engine, others, t: translate, openNotifiedSession: vi.fn() }),
        { initialProps },
      );
    }

    it("ほかのエンジンに切り替えて戻っても、開いていないセッションの未読の印が残る", () => {
      const { result, rerender } = show({ engine: null, current: [at("one", 0)], others: [on("mirage", [at("two", 0)])] });
      rerender({ engine: null, current: [at("one", 1)], others: [on("mirage", [at("two", 0)])] });
      expect([...result.current]).toEqual(["one"]);

      rerender({ engine: "mirage", current: [at("two", 0)], others: [on(null, [at("one", 1)])] });
      expect([...result.current]).toEqual([]);

      rerender({ engine: null, current: [at("one", 1)], others: [on("mirage", [at("two", 0)])] });
      expect([...result.current]).toEqual(["one"]);
    });

    it("選んでいないエンジンのセッションが通知を受けると、そのエンジンを選んだときに、そのセッションに未読の印が付く", () => {
      const { result, rerender } = show({ engine: null, current: [at("one", 0)], others: [on("mirage", [at("two", 0), at("three", 0)])] });
      rerender({ engine: null, current: [at("one", 0)], others: [on("mirage", [at("two", 1), at("three", 0)])] });
      expect([...result.current]).toEqual([]);

      rerender({ engine: "mirage", current: [at("two", 1), at("three", 0)], others: [on(null, [at("one", 0)])] });
      expect([...result.current]).toEqual(["two"]);

      rerender({ engine: "mirage", current: [at("two", 1), at("three", 0)], others: [on(null, [at("one", 0)])], active: "two" });
      expect([...result.current]).toEqual([]);
    });

    it("最後に読んでから選ぶまでに届いた通知も、選んだあとに未読の印になる", () => {
      const { result, rerender } = show({ engine: null, current: [], others: [on("mirage", [at("two", 0)])] });

      rerender({ engine: "mirage", current: [at("two", 1)], others: [on("mirage", [at("two", 0)])] });

      expect([...result.current]).toEqual(["two"]);
    });

    it("最初に読んだときに既にあった通知は、未読にしない", () => {
      const { result, rerender } = show({ engine: null, current: [], others: [on("mirage", [at("two", 3)])] });

      rerender({ engine: "mirage", current: [at("two", 3)], others: noOthers });

      expect([...result.current]).toEqual([]);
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
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: "one", listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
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
          useTerminalNotifications(current, { activeSessionId: active, listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
        { initialProps: { current: [initial], active: null as string | null } },
      );
      rerender({ current: [notified(1)], active: null });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());
      expect(bridge.cancelNotification).not.toHaveBeenCalled();

      focused.mockReturnValue(true);
      rerender({ current: [notified(1)], active: "one" });

      await waitFor(() => expect(bridge.cancelNotification).toHaveBeenCalledWith("sshc-terminal-one"));
    });

    // 同じセッションの通知は同じ tag で出るので、OS の通知センターでは新しい通知が古い通知を置き換える。
    it("sends a newer notification of the same session under the same tag so that it replaces the older one", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const { rerender } = renderHook(
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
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
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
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
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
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
        ({ current }: { current: TerminalSession[] }) => useTerminalNotifications(current, { activeSessionId: null, listReceived: true, runTarget: null, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
        { initialProps: { current: [initial] } },
      );
      rerender({ current: [notified(1)] });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());

      rerender({ current: [] });

      await waitFor(() => expect(bridge.cancelNotification).toHaveBeenCalledWith("sshc-terminal-one"));
    });

    it("keeps the notifications of an engine when the person chooses another one", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const other: TerminalSession = { ...initial, id: "two" };
      const { rerender } = renderHook(
        ({ current, received, engine }: { current: TerminalSession[]; received: boolean; engine: string | null }) =>
          useTerminalNotifications(current, { activeSessionId: null, listReceived: received, runTarget: engine, others: noOthers, t: translate, openNotifiedSession: vi.fn() }),
        { initialProps: { current: [initial], received: true, engine: null as string | null } },
      );
      rerender({ current: [notified(1)], received: true, engine: null });
      await waitFor(() => expect(bridge.showNotification).toHaveBeenCalled());

      // 選び替えた直後は前のエンジンの一覧のまま、次に空になり、最後に新しいエンジンの一覧になる。
      rerender({ current: [notified(1)], received: false, engine: "mirage" });
      rerender({ current: [], received: false, engine: "mirage" });
      rerender({ current: [other], received: true, engine: "mirage" });
      expect(bridge.cancelNotification).not.toHaveBeenCalled();

      rerender({ current: [], received: true, engine: "mirage" });
      expect(bridge.cancelNotification).toHaveBeenCalledExactlyOnceWith("sshc-terminal-two@mirage");
    });

    it("選び直したエンジンに届かず一覧を受け取れないあいだは、未読の印も、出ている通知も片付けない", async () => {
      const bridge = fakeAndroidBridge();
      window.sshcAndroid = bridge;
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      const listing = (...sessions: TerminalSession[]) => ({ sessions, maxSessions: 50 });
      let answerOfMirage = async () => listing(initial);
      const mirage = { terminalSessions: () => answerOfMirage() } as unknown as TerminalSessionsApi;
      const thisMachine = { terminalSessions: async () => listing() } as unknown as TerminalSessionsApi;
      const openNotifiedSession = vi.fn();
      // 初期値の型を先に決める。renderHook は初期値から引数の型を決めるので、文字列だけにすると、あとで null を渡せない。
      const onMirage: { engine: string | null } = { engine: "mirage" };
      const { result, rerender } = renderHook(({ engine }: { engine: string | null }) => {
        const listed = useTerminalSessions(engine === null ? thisMachine : mirage, translate);
        const unread = useTerminalNotifications(listed.sessions, {
          activeSessionId: null, listReceived: listed.listReceived, runTarget: engine, others: noOthers, t: translate, openNotifiedSession,
        });
        return { listed, unread };
      }, { initialProps: onMirage });
      await waitFor(() => expect(result.current.listed.listReceived).toBe(true));
      answerOfMirage = async () => listing(notified(1));
      await act(async () => { await result.current.listed.refresh(); });
      expect([...result.current.unread]).toEqual(["one"]);

      rerender({ engine: null });
      await waitFor(() => expect(result.current.listed.listReceived).toBe(true));
      answerOfMirage = async () => { throw new ApiError("remote_engine_unreachable", 502, null); };
      rerender({ engine: "mirage" });
      await waitFor(() => expect(result.current.listed.remoteRefusal).not.toBeNull());

      expect([...result.current.unread]).toEqual(["one"]);
      expect(bridge.cancelNotification).not.toHaveBeenCalled();
    });
  });
});
