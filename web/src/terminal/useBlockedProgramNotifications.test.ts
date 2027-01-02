import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTargetsOf } from "../api/runTargetNames";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { en } from "../i18n/messages";
import { fakeWebLocks } from "../testing/webLocks";
import { installFakeBrowserNotification } from "../ui/fakeBrowserNotification";
import { playNotificationSound } from "./notificationSound";
import type { OpenNotifiedSession } from "./sessionNotificationAnnouncement";
import { terminalNotificationTag } from "./notificationTags";
import type { SeenProgramStatus } from "./programStatus";
import { useBlockedProgramNotifications, type ProgramWaitSource } from "./useBlockedProgramNotifications";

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

const nothingSeen: SeenProgramStatus = new Map();

function on(runTarget: string | null, sessions: TerminalSession[], seenProgramStatus = nothingSeen): ProgramWaitSource {
  return { runTarget, sessions, seenProgramStatus };
}

function renderSources(initial: ProgramWaitSource[], openNotifiedSession: OpenNotifiedSession = vi.fn()) {
  const { rerender, unmount } = renderHook(
    ({ sources }) => useBlockedProgramNotifications(sources, { enabled: true, t: translate, openNotifiedSession }),
    { initialProps: { sources: initial } },
  );
  return { read: (...sources: ProgramWaitSource[]) => rerender({ sources }), unmount };
}

function renderWith(initial: TerminalSession, enabled = true, openNotifiedSession: OpenNotifiedSession = vi.fn()) {
  return renderHook(
    ({ session, on: enabledNow }: { session: TerminalSession; on: boolean }) => useBlockedProgramNotifications([on(null, [session])], { enabled: enabledNow, t: translate, openNotifiedSession }),
    { initialProps: { session: initial, on: enabled } },
  );
}

function setPageHidden(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("useBlockedProgramNotifications", () => {
  let shown: ReturnType<typeof installFakeBrowserNotification>["shown"];

  beforeEach(() => {
    ({ shown } = installFakeBrowserNotification());
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    vi.mocked(playNotificationSound).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function expectNoNotification() {
    expect(shown).toHaveLength(0);
    expect(playNotificationSound).not.toHaveBeenCalled();
  }

  it("notifies a person who is away with the notification sound, as the session's row says it, and opens the session when clicked", () => {
    const open = vi.fn();
    const { rerender } = renderWith(working, true, open);

    rerender({ session: waiting, on: true });

    expect(playNotificationSound).toHaveBeenCalledOnce();
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe("orchid（Claude Code）");
    expect(shown[0]?.options.body).toBe("Needs permission · approve Bash");
    shown[0]?.onclick?.();
    expect(open).toHaveBeenCalledExactlyOnceWith({ runTarget: null, sessionId: "one" });
  });

  it("says nothing new while the program goes on waiting", () => {
    const { rerender } = renderWith(working);
    rerender({ session: waiting, on: true });
    const reworded = { state: "blocked", message: "other words", version: 3, changedAt: "2026-12-08T09:00:00Z" } as const;
    rerender({ session: { ...waiting, programStatus: reworded, mainProgramStatus: reworded }, on: true });

    expect(shown).toHaveLength(1);
  });

  it("待っているあいだにリモートセッションの接続名が変わっても、もう一度知らせず、待ちが終わると前の名前で出した通知を取り下げる", () => {
    runTargetsOf([{ alias: "r100" }]);
    const { read } = renderSources([on("r100", [working])]);
    read(on("r100", [waiting]));
    expect(shown[0]?.options.tag).toBe("sshc-terminal-one@r100");

    runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }]);
    read(on("r100", [{ ...waiting }]));
    expect(shown).toHaveLength(1);
    expect(shown[0]?.close).not.toHaveBeenCalled();
    read(on("r100", [working]));
    expect(shown[0]?.close).toHaveBeenCalledOnce();

    const again = { ...waitingStatus, version: 3, changedAt: "2026-12-08T09:10:00Z" };
    read(on("r100", [{ ...waiting, programStatus: again, mainProgramStatus: again }]));
    expect(shown[1]?.title).toBe("mirage › orchid（Claude Code）");
    expect(shown[1]?.options.tag).toBe("sshc-terminal-one@mirage");
  });

  it("takes the notification back once the program stops waiting", () => {
    const { rerender } = renderWith(working);
    rerender({ session: waiting, on: true });
    expect(shown[0]?.close).not.toHaveBeenCalled();

    rerender({ session: working, on: true });

    expect(shown[0]?.close).toHaveBeenCalledOnce();
  });

  it("takes a program already waiting at first sight as history", () => {
    renderWith(waiting);
    expectNoNotification();
  });

  it("leaves a person looking at sshc to the session's row", () => {
    vi.mocked(document.hasFocus).mockReturnValue(true);
    const { rerender } = renderWith(working);

    rerender({ session: waiting, on: true });

    expectNoNotification();
  });

  it("notifies a person who is away when a subagent waits while its parent works", () => {
    const { rerender } = renderWith(working);

    rerender({ session: subagentWaiting, on: true });

    expect(shown.map(({ options }) => options.body)).toEqual(["Has a question · Which branch?"]);
  });

  it("says nothing when only a subagent fails", () => {
    const { rerender } = renderWith(working);

    rerender({ session: subagentFailed, on: true });

    expectNoNotification();
  });

  // Android では、アプリが画面を通さずに通知する。
  it("does nothing when another part of the app notifies", () => {
    const { rerender } = renderWith(working, false);

    rerender({ session: waiting, on: false });

    expectNoNotification();
  });

  // 「完了」は一覧の行の印だけが伝える。Esc で止めたとき（idle に戻る）、ターンの合間、サブエージェントだけが
  // 終わったときも、音も通知も出さない。
  it("neither sounds nor notifies when the program finishes, is stopped with Esc, or only a subagent finishes", () => {
    const { rerender } = renderWith(working);

    const done = { state: "done", message: "Docs built", version: 3, changedAt: "2026-12-08T09:00:00Z" } as const;
    rerender({ session: { ...working, programStatus: done, mainProgramStatus: done }, on: true });
    rerender({ session: { ...working, programStatus: { state: "idle", version: 4, changedAt: "2026-12-08T09:00:00Z" }, mainProgramStatus: { state: "idle", version: 4, changedAt: "2026-12-08T09:00:00Z" } }, on: true });
    rerender({ session: { ...working, programStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" }, mainProgramStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" } }, on: true });
    rerender({ session: { ...working, programStatus: { state: "done", version: 7, changedAt: "2026-12-08T09:00:00Z" }, mainProgramStatus: { state: "working", version: 6, changedAt: "2026-12-08T09:00:00Z" } }, on: true });

    expectNoNotification();
  });

  describe("leaving sshc", () => {
    beforeEach(() => vi.mocked(document.hasFocus).mockReturnValue(true));

    it("notifies about a program that started waiting out of the person's sight, and opens the session when clicked", () => {
      const open = vi.fn();
      renderSources([on(null, [waiting])], open);
      expectNoNotification();

      setPageHidden(true);

      expect(shown.map(({ title, options }) => [title, options.tag])).toEqual([["orchid（Claude Code）", terminalNotificationTag({ runTarget: null, sessionId: "one" })]]);
      shown[0]?.onclick?.();
      expect(open).toHaveBeenCalledExactlyOnceWith({ runTarget: null, sessionId: "one" });
    });

    it("stays quiet about a wait the person saw", () => {
      renderSources([on(null, [waiting], new Map([["one", waitingStatus.version]]))]);
      setPageHidden(true);
      expectNoNotification();
    });

    it("stays quiet about a program that is not waiting, and about a subagent that failed while its parent works", () => {
      renderSources([on(null, [working, { ...subagentFailed, id: "two" }])]);
      setPageHidden(true);
      expectNoNotification();
    });

    it("announces a subagent that waits while its parent works", () => {
      renderSources([on(null, [subagentWaiting])]);
      setPageHidden(true);
      expect(shown).toHaveLength(1);
    });

    it("announces one wait once, however many times the person comes and goes, and even when the program reports it again in other words", () => {
      const { read } = renderSources([on(null, [waiting])]);
      setPageHidden(true);
      setPageHidden(false);
      // 同じ記録が待ちのまま報告し直すと、版は進むが、状態になった時刻（changedAt）は変わらない。
      const reworded = { ...waitingStatus, message: "approve Bash: npm test", version: 4 };
      read(on(null, [{ ...waiting, programStatus: reworded, mainProgramStatus: reworded }]));
      setPageHidden(true);
      expect(shown).toHaveLength(1);
    });

    it("does not announce again a wait that was announced when it started", () => {
      vi.mocked(document.hasFocus).mockReturnValue(false);
      const { read } = renderSources([on(null, [working])]);
      read(on(null, [waiting]));
      expect(shown).toHaveLength(1);

      window.dispatchEvent(new Event("blur"));

      expect(shown).toHaveLength(1);
    });

    it("notifies when another window takes the focus", () => {
      renderSources([on(null, [waiting])]);
      vi.mocked(document.hasFocus).mockReturnValue(false);

      window.dispatchEvent(new Event("blur"));

      expect(shown).toHaveLength(1);
    });

    it("does not count coming back to the tab as leaving", () => {
      renderSources([on(null, [waiting])]);
      setPageHidden(false);
      expectNoNotification();
    });
  });

  describe("on an engine the page has not chosen", () => {
    it("notifies a person who is away, names the remote session first, and opens the session there when clicked", () => {
      const open = vi.fn();
      const { read } = renderSources([on(null, []), on("pelican", [working])], open);

      read(on(null, []), on("pelican", [waiting]));

      expect(shown.map(({ title, options }) => [title, options.tag])).toEqual([
        ["pelican › orchid（Claude Code）", terminalNotificationTag({ runTarget: "pelican", sessionId: "one" })],
      ]);
      shown[0]?.onclick?.();
      expect(open).toHaveBeenCalledExactlyOnceWith({ runTarget: "pelican", sessionId: "one" });
    });

    it("notifies about this machine's sessions while a remote session is chosen", () => {
      const { read } = renderSources([on("pelican", []), on(null, [working])]);
      read(on("pelican", []), on(null, [waiting]));
      expect(shown.map(({ title }) => title)).toEqual(["orchid（Claude Code）"]);
    });

    it("tells sessions of the same id on two engines apart", () => {
      const { read } = renderSources([on("mirage", [working]), on("pelican", [working])]);
      read(on("mirage", [waiting]), on("pelican", [waiting]));
      expect(shown).toHaveLength(2);

      read(on("mirage", [working]), on("pelican", [waiting]));

      expect(shown[0]?.close).toHaveBeenCalledOnce();
      expect(shown[1]?.close).not.toHaveBeenCalled();
    });

    it("keeps the notification, and says nothing new, when the engine is missing from one read", () => {
      const { read } = renderSources([on(null, []), on("pelican", [working])]);
      read(on(null, []), on("pelican", [waiting]));

      read(on(null, []));
      read(on(null, []), on("pelican", [waiting]));

      expect(shown).toHaveLength(1);
      expect(shown[0]?.close).not.toHaveBeenCalled();
    });

    it("says nothing new when the person chooses the engine and goes back", () => {
      const { read } = renderSources([on(null, []), on("pelican", [working])]);
      read(on(null, []), on("pelican", [waiting]));
      read(on("pelican", [waiting]), on(null, []));
      read(on(null, []), on("pelican", [waiting]));
      expect(shown).toHaveLength(1);
    });
  });

  describe("in several tabs of the same browser", () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    beforeEach(() => vi.stubGlobal("navigator", { locks: fakeWebLocks() }));

    it("notifies about one wait from one tab, whichever engine each tab has chosen", async () => {
      const first = renderSources([on(null, []), on("pelican", [working])]);
      const second = renderSources([on("pelican", [working]), on(null, [])]);

      first.read(on(null, []), on("pelican", [waiting]));
      second.read(on("pelican", [waiting]), on(null, []));
      await settle();

      expect(shown).toHaveLength(1);
    });

    it("leaves a wait the person saw in another tab alone", async () => {
      renderSources([on("pelican", [waiting], new Map([["one", waitingStatus.version]])), on(null, [])]);
      const other = renderSources([on(null, []), on("pelican", [working])]);
      await settle();

      other.read(on(null, []), on("pelican", [waiting]));
      await settle();

      expectNoNotification();
    });

    it("notifies about the next wait of the same session", async () => {
      const first = renderSources([on("pelican", [working])]);
      const second = renderSources([on("pelican", [working])]);
      for (const { read } of [first, second]) read(on("pelican", [waiting]));
      await settle();
      for (const { read } of [first, second]) read(on("pelican", [working]));
      const nextStatus = { ...waitingStatus, version: 5, changedAt: "2026-12-08T09:10:00Z" };
      for (const { read } of [second, first]) read(on("pelican", [{ ...waiting, programStatus: nextStatus, mainProgramStatus: nextStatus }]));
      await settle();

      expect(shown).toHaveLength(2);
    });
  });
});
