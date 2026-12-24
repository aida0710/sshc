import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import type { Translate } from "../i18n/context";
import { en } from "../i18n/messages";
import { nextWaitingSession } from "./nextWaitingSession";
import { activityRowKey, activitySessions, groupSessionsByActivity, type RunTargetActivitySource } from "./sessionActivity";

const translate = ((key) => en[key]) as Translate;
const shown: TerminalWorkspace = { id: "default", name: "", hidden: false, builtIn: true };
const hidden: TerminalWorkspace = { id: "archive", name: "Archive", hidden: true, builtIn: false };

type ProgramState = NonNullable<TerminalSession["programStatus"]>["state"];

function session(id: string, state: ProgramState, minute: number): TerminalSession {
  return {
    id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
    programStatus: { state, version: 1, changedAt: `2026-12-08T09:${String(minute).padStart(2, "0")}:00Z` },
  };
}

function source(runTarget: string | null, sessions: TerminalSession[]): RunTargetActivitySource {
  return { runTarget, sessions, workspaces: [shown, hidden], unread: new Set(), seenProgramStatus: new Map() };
}

// 状態ごとの並びは、待ち始めたのが新しいものを上に置く。上から newest（pelican）、middle、oldest の順になる。
const sources = [
  source(null, [session("oldest", "blocked", 1), session("busy", "working", 9), session("middle", "blocked", 5)]),
  source("pelican", [session("newest", "blocked", 7), session("finished", "done", 8)]),
];
const newest = { runTarget: "pelican", sessionId: "newest" };
const middle = { runTarget: null, sessionId: "middle" };
const oldest = { runTarget: null, sessionId: "oldest" };

function next(current: { runTarget: string | null; sessionId: string } | null, from = sources, showHidden = false) {
  return nextWaitingSession({ sources: from, current, showHidden, t: translate });
}

describe("nextWaitingSession", () => {
  it("goes down the waiting sessions in the order the list by status shows them, across engines, and round to the top", () => {
    const rows = groupSessionsByActivity(activitySessions({ sources, showHidden: false, t: translate }))[0]!.entries.map(activityRowKey);
    expect(rows).toEqual([newest, middle, oldest].map(({ runTarget, sessionId }) => activityRowKey({ runTarget, session: { id: sessionId } })));

    expect(next(newest)).toEqual(middle);
    expect(next(middle)).toEqual(oldest);
    expect(next(oldest)).toEqual(newest);
  });

  it("starts at the top from a session that is not waiting, and from no session", () => {
    expect(next({ runTarget: null, sessionId: "busy" })).toEqual(newest);
    expect(next(null)).toEqual(newest);
  });

  it("finds nothing when no session is waiting, or only the current one is", () => {
    expect(next(null, [source(null, [session("busy", "working", 1)])])).toBeNull();
    expect(next({ runTarget: null, sessionId: "one" }, [source(null, [session("one", "blocked", 1)])])).toBeNull();
  });

  it("tells the same session id on two engines apart", () => {
    const twins = [source(null, [session("same", "blocked", 1)]), source("pelican", [session("same", "blocked", 2)])];
    expect(next({ runTarget: "pelican", sessionId: "same" }, twins)).toEqual({ runTarget: null, sessionId: "same" });
  });

  it("passes over hidden workspaces unless the sidebar shows them", () => {
    const withHidden = [source(null, [session("one", "blocked", 1), { ...session("away", "blocked", 2), workspaceId: "archive" }])];
    expect(next(null, withHidden)).toEqual({ runTarget: null, sessionId: "one" });
    expect(next(null, withHidden, true)).toEqual({ runTarget: null, sessionId: "away" });
  });
});
