import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RemoteEngineList, RemoteEnginesApi } from "../api/remoteEngines";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import { useOtherRunTargetSessions } from "./useOtherRunTargetSessions";

function session(id: string): TerminalSession {
  return { id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "" };
}

const workspaces: TerminalWorkspace[] = [{ id: "default", name: "", hidden: false, builtIn: true }];

// エンジンごとのセッション。null はこのマシン。
const sessionsOf = new Map<string | null, TerminalSession[]>([
  [null, [session("r100")]],
  ["pelican", [session("mirage")]],
  ["dunlin", [session("heron")]],
]);

vi.mock("../api/terminalSessions", () => ({
  terminalSessionsApi: { terminalSessions: async () => ({ sessions: sessionsOf.get(null), maxSessions: 50 }) },
  runTargetTerminalSessionsApi: (alias: string) => ({ terminalSessions: async () => ({ sessions: sessionsOf.get(alias), maxSessions: 50 }) }),
}));

vi.mock("../api/terminalWorkspaces", () => ({
  terminalWorkspacesApi: { list: async () => ({ workspaces, maxWorkspaces: 50 }) },
  createTerminalWorkspacesApi: () => ({ list: async () => ({ workspaces, maxWorkspaces: 50 }) }),
}));

function enginesApi(listed: RemoteEngineList): RemoteEnginesApi {
  return { list: vi.fn(async () => listed) } as unknown as RemoteEnginesApi;
}

const pelicanAndDunlin: RemoteEngineList = { engines: [{ id: "pelican", alias: "pelican", connected: true }, { id: "dunlin", alias: "dunlin", connected: false }] };

function sessionIds(others: ReturnType<typeof useOtherRunTargetSessions>["others"]) {
  return others.map((other) => [other.runTarget, other.sessions.map((candidate) => candidate.id)]);
}

describe("useOtherRunTargetSessions", () => {
  it("つながっているほかのリモートセッションのセッションだけを読む", async () => {
    const { result } = renderHook(() => useOtherRunTargetSessions({ api: enginesApi(pelicanAndDunlin), selected: null, enabled: true, listShown: true }));

    await waitFor(() => expect(sessionIds(result.current.others)).toEqual([["pelican", ["mirage"]]]));
    expect(result.current.others[0]?.workspaces).toEqual(workspaces);
  });

  it("リモートセッションを選んでいるあいだは、このマシンのセッションも読み、選んでいるものは読まない", async () => {
    const { result } = renderHook(() => useOtherRunTargetSessions({ api: enginesApi(pelicanAndDunlin), selected: "pelican", enabled: true, listShown: true }));

    await waitFor(() => expect(sessionIds(result.current.others)).toEqual([[null, ["r100"]]]));
  });

  it("選び直すと、選んだものをすぐにほかのエンジンから外す", async () => {
    const { result, rerender } = renderHook(({ selected }) => useOtherRunTargetSessions({ api: enginesApi(pelicanAndDunlin), selected, enabled: true, listShown: true }), {
      initialProps: { selected: null as string | null },
    });
    await waitFor(() => expect(sessionIds(result.current.others)).toEqual([["pelican", ["mirage"]]]));

    rerender({ selected: "pelican" });

    expect(result.current.others.some((other) => other.runTarget === "pelican")).toBe(false);
    await waitFor(() => expect(sessionIds(result.current.others)).toEqual([[null, ["r100"]]]));
  });

  describe("選んでいないエンジンのセッションが通知を受けたとき", () => {
    const thisMachinesSessions = sessionsOf.get(null);
    const pollMs = 5_000;

    afterEach(() => {
      vi.useRealTimers();
      sessionsOf.set(null, thisMachinesSessions ?? []);
    });

    async function chooseRemoteThenNotifyOnThisMachine() {
      vi.useFakeTimers();
      const api = enginesApi(pelicanAndDunlin);
      const remoteChosen: { selected: string | null } = { selected: "pelican" };
      const { result, rerender } = renderHook(({ selected }) => useOtherRunTargetSessions({ api, selected, enabled: true, listShown: true }), {
        initialProps: remoteChosen,
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect([...result.current.unread]).toEqual([]);
      sessionsOf.set(null, [{ ...session("r100"), notificationVersion: 1 }]);
      await act(async () => { await vi.advanceTimersByTimeAsync(pollMs); });
      return { result, rerender };
    }

    it("リモートセッションを選んでいるあいだ、このマシンにも印を付ける", async () => {
      const { result } = await chooseRemoteThenNotifyOnThisMachine();
      expect([...result.current.unread]).toEqual([null]);
    });

    it("このマシンを選ぶと印が消え、また離れても、見た通知では付かない", async () => {
      const { result, rerender } = await chooseRemoteThenNotifyOnThisMachine();

      rerender({ selected: null });
      expect([...result.current.unread]).toEqual([]);

      rerender({ selected: "pelican" });
      await act(async () => { await vi.advanceTimersByTimeAsync(pollMs); });
      expect([...result.current.unread]).toEqual([]);
    });
  });
});
