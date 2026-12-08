import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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

const pelicanAndDunlin: RemoteEngineList = { engines: [{ alias: "pelican", connected: true }, { alias: "dunlin", connected: false }] };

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
});
