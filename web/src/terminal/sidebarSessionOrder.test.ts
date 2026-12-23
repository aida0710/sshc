import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import { translatorFor } from "../testing/translator";
import type { RunTargetActivitySource } from "./sessionActivity";
import { listedNeighbour, sidebarSessionOrder, type SidebarSession } from "./sidebarSessionOrder";

const t = translatorFor("en");

const workspaces: TerminalWorkspace[] = [
  { id: "default", name: "", builtIn: true, hidden: false },
  { id: "agents", name: "", builtIn: true, hidden: true },
  { id: "w1", name: "api", builtIn: false, hidden: false },
];

function session(id: string, workspaceId = "default", overrides: Partial<TerminalSession> = {}): TerminalSession {
  return { id, kind: "ssh", workspaceId, alias: id, title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "", ...overrides };
}

const waiting: Partial<TerminalSession> = { programStatus: { state: "blocked", version: 1, changedAt: "2026-12-08T09:05:00Z" } };

function source(sessions: TerminalSession[], runTarget: string | null = null): RunTargetActivitySource {
  return { runTarget, sessions, workspaces, unread: new Set(), seenProgramStatus: new Map() };
}

const shownByDefault = { showHidden: false, collapsed: new Set<string>(), t };

function listedIds(order: readonly SidebarSession[]): string[] {
  return order.filter((entry) => entry.listed).map((entry) => entry.sessionId);
}

describe("サイドバーの並び", () => {
  // sshc エンジンの一覧は開いた順なので、ワークスペースをまたいで開くと、画面の並びと食い違う。
  it("ワークスペースごとの並びでは、開いた順ではなく、ワークスペースごとにまとめた順になる", () => {
    const sources = [source([session("r100"), session("mirage", "w1"), session("pelican")])];
    expect(listedIds(sidebarSessionOrder({ grouping: "workspace", sources, ...shownByDefault }))).toEqual(["r100", "pelican", "mirage"]);
  });

  it("状態ごとの並びでは、ほかのリモートセッションのものも含めて、状態のまとまりの順になる", () => {
    const sources = [source([session("r100"), session("mirage")]), source([session("dunlin", "default", waiting)], "bastion")];
    const order = sidebarSessionOrder({ grouping: "status", sources, ...shownByDefault });
    expect(order.map(({ runTarget, sessionId }) => [runTarget, sessionId])).toEqual([["bastion", "dunlin"], [null, "r100"], [null, "mirage"]]);
  });

  it("たたんだワークスペースと隠したワークスペースのセッションは、場所は持つが、行は出ていない", () => {
    const sources = [source([session("r100"), session("mirage", "agents"), session("pelican", "w1")])];
    const order = sidebarSessionOrder({ grouping: "workspace", sources, ...shownByDefault, collapsed: new Set(["w1"]) });
    expect(order.map(({ sessionId, listed }) => [sessionId, listed])).toEqual([["r100", true], ["mirage", false], ["pelican", false]]);
  });
});

describe("1つ上と1つ下のセッション", () => {
  const order: SidebarSession[] = [
    { runTarget: null, sessionId: "r100", listed: true },
    { runTarget: null, sessionId: "mirage", listed: false },
    { runTarget: null, sessionId: "pelican", listed: true },
    { runTarget: null, sessionId: "dunlin", listed: true },
  ];
  const from = (sessionId: string) => ({ runTarget: null, sessionId });

  it("いちばん下の行の下と、いちばん上の行の上には、何も無い", () => {
    expect(listedNeighbour(order, from("dunlin"), "below")).toBeUndefined();
    expect(listedNeighbour(order, from("r100"), "above")).toBeUndefined();
  });

  it("行の出ていないセッションは飛ばす", () => {
    expect(listedNeighbour(order, from("r100"), "below")?.sessionId).toBe("pelican");
    expect(listedNeighbour(order, from("pelican"), "above")?.sessionId).toBe("r100");
  });

  it("行の出ていないセッションを見ているときは、その場所から数える", () => {
    expect(listedNeighbour(order, from("mirage"), "below")?.sessionId).toBe("pelican");
    expect(listedNeighbour(order, from("mirage"), "above")?.sessionId).toBe("r100");
  });

  it("何も見ていないときは、下へは先頭の行、上へは最後の行になる", () => {
    expect(listedNeighbour(order, null, "below")?.sessionId).toBe("r100");
    expect(listedNeighbour(order, null, "above")?.sessionId).toBe("dunlin");
  });
});
