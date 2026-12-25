import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import { translatorFor } from "../testing/translator";
import {
  activityChangedAt,
  activityMessage,
  activityNeedsAttention,
  activitySessions,
  groupSessionsByActivity,
  type ActivitySession,
  type RunTargetActivitySource,
} from "./sessionActivity";

const t = translatorFor("en");

function session(id: string, overrides: Partial<TerminalSession> = {}): TerminalSession {
  return { id, kind: "ssh", workspaceId: "default", alias: id, title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "", ...overrides };
}

function status(state: NonNullable<TerminalSession["programStatus"]>["state"], changedAt: string, more: Partial<NonNullable<TerminalSession["programStatus"]>> = {}): Pick<TerminalSession, "programStatus"> {
  return { programStatus: { state, version: 1, changedAt, ...more } };
}

const workspaces: TerminalWorkspace[] = [
  { id: "default", name: "", builtIn: true, hidden: false },
  { id: "agents", name: "", builtIn: true, hidden: true },
  { id: "w1", name: "api", builtIn: false, hidden: false },
];

function source(sessions: TerminalSession[], overrides: Partial<RunTargetActivitySource> = {}): RunTargetActivitySource {
  return { runTarget: null, sessions, workspaces, unread: new Set(), seenProgramStatus: new Map(), ...overrides };
}

function rows(...sources: RunTargetActivitySource[]): ActivitySession[] {
  return activitySessions({ sources, showHidden: false, t });
}

function grouped(entries: ActivitySession[]): [string, string[]][] {
  return groupSessionsByActivity(entries).map(({ group, entries: members }) => [group, members.map((entry) => entry.session.id)]);
}

describe("状態ごとの並び", () => {
  it("待っている・失敗・終わった・作業中・そのほかの順にまとめ、行の無いまとまりは出さない", () => {
    const entries = rows(source([
      session("r100"),
      session("mirage", status("working", "2026-12-08T09:05:00Z")),
      session("pelican", status("blocked", "2026-12-08T09:06:00Z", { kind: "permission" })),
      session("dunlin", status("done", "2026-12-08T09:07:00Z")),
    ]));

    expect(grouped(entries)).toEqual([["blocked", ["pelican"]], ["done", ["dunlin"]], ["working", ["mirage"]], ["other", ["r100"]]]);
  });

  it("シェルを残して依頼を終えた Claude Code は、終わったものにまとめ、終えた時刻は分からないものとする", () => {
    const main = { state: "working" as const, app: "claude-code", message: "1 shell still running", version: 2, changedAt: "2026-12-08T09:05:00Z" };
    const entries = rows(source([session("mirage", { programStatus: main, mainProgramStatus: main })]));

    expect(grouped(entries)).toEqual([["done", ["mirage"]]]);
    expect(activityChangedAt(entries[0]!)).toBeUndefined();
  });

  it("接続に失敗したセッションと、失敗で終わったセッションも失敗にまとめる", () => {
    const entries = rows(source([
      session("r100", { state: "exited", problem: "connect_refused" }),
      session("mirage", { state: "exited", exited: { code: 1, signal: "", at: "2026-12-08T09:10:00Z" } }),
      session("pelican", { state: "exited", exited: { code: 0, signal: "", at: "2026-12-08T09:10:00Z" } }),
    ]));

    expect(grouped(entries)).toEqual([["failed", ["mirage", "r100"]], ["other", ["pelican"]]]);
  });

  it("見た結果は終わったにまとめず、まだ見ていない通知のあるセッションは終わったにまとめる", () => {
    const seen = session("r100", status("done", "2026-12-08T09:07:00Z"));
    const notified = session("mirage", { lastNotification: { title: "Build", body: "finished", occurredAt: "2026-12-08T09:08:00Z" } });
    const entries = rows(source([seen, notified], { seenProgramStatus: new Map([["r100", 1]]), unread: new Set(["mirage"]) }));

    expect(grouped(entries)).toEqual([["done", ["mirage"]], ["other", ["r100"]]]);
  });

  it("まとまりの中は状態の変わった時刻が新しい順に並べ、文だけが変わっても順は変えない", () => {
    const older = session("r100", status("working", "2026-12-08T09:00:00Z", { message: "Reading files" }));
    const newer = session("mirage", status("working", "2026-12-08T09:05:00Z"));
    expect(grouped(rows(source([older, newer])))).toEqual([["working", ["mirage", "r100"]]]);

    const saidMore = session("r100", status("working", "2026-12-08T09:00:00Z", { message: "Editing App.tsx", version: 2 }));
    expect(grouped(rows(source([saidMore, newer])))).toEqual([["working", ["mirage", "r100"]]]);
  });

  it("リモートセッションのセッションも、このマシンのセッションと同じまとまりに並べる", () => {
    const here = source([session("r100", status("working", "2026-12-08T09:00:00Z"))]);
    const there = source([session("mirage", status("blocked", "2026-12-08T09:01:00Z"))], { runTarget: "pelican" });

    const entries = rows(here, there);

    expect(groupSessionsByActivity(entries).map(({ group, entries: members }) => [group, members.map((entry) => entry.runTarget)]))
      .toEqual([["blocked", ["pelican"]], ["working", [null]]]);
  });

  it("隠したワークスペースのセッションは、出すと選んだときだけ並べ、行にはワークスペースの名前を持たせる", () => {
    const sessions = [session("r100", { workspaceId: "agents" }), session("mirage", { workspaceId: "w1" })];

    expect(rows(source(sessions)).map((entry) => [entry.session.id, entry.workspaceName])).toEqual([["mirage", "api"]]);
    expect(activitySessions({ sources: [source(sessions)], showHidden: true, t }).map((entry) => entry.session.id)).toEqual(["r100", "mirage"]);
  });

  it("手を出すまで進まないのは、待っているものと失敗したものだけ", () => {
    const [blocked, failed, done, working] = rows(source([
      session("r100", status("blocked", "2026-12-08T09:00:00Z")),
      session("mirage", status("error", "2026-12-08T09:00:00Z")),
      session("pelican", status("done", "2026-12-08T09:00:00Z")),
      session("dunlin", status("working", "2026-12-08T09:00:00Z")),
    ]));

    expect([blocked, failed, done, working].map((entry) => entry !== undefined && activityNeedsAttention(entry))).toEqual([true, true, false, false]);
  });
});

describe("行の下に出す文", () => {
  it("接続を待つセッションは、すぐ上の名前をくり返さずに、接続の段階を言う", () => {
    const [entry] = rows(source([session("mirage", {
      state: "connecting",
      presentation: { displayTitle: "mirage", titleSource: "connection", titlePinned: false },
      progress: { phase: "host_key", alias: "mirage", hostName: "192.0.2.10", user: "ops", hop: 1, hops: 1 },
    })]));
    expect(activityMessage(t, entry!)?.text).toBe("checking the host key");
  });

  it("待っているものは、何を待っているかと文を枠で囲んで出す", () => {
    const [entry] = rows(source([session("r100", status("blocked", "2026-12-08T09:00:00Z", { kind: "permission", message: "Run npm test?" }))]));

    expect(entry !== undefined && activityMessage(t, entry)).toEqual({ text: `${t("terminal.programStatusPermission")} · Run npm test?`, framed: true });
  });

  it("作業中のものはプログラムの最新の文を枠なしで出し、文が無ければ何も出さない", () => {
    const [saying, quiet] = rows(source([
      session("r100", status("working", "2026-12-08T09:00:00Z", { message: "Editing App.tsx" })),
      session("mirage", status("working", "2026-12-08T09:00:00Z")),
    ]));

    expect(saying !== undefined && activityMessage(t, saying)).toEqual({ text: "Editing App.tsx", framed: false });
    expect(quiet !== undefined && activityMessage(t, quiet)).toBeNull();
  });

  it("接続に失敗したセッションは、失敗の理由を枠で囲んで出す", () => {
    const [entry] = rows(source([session("r100", { state: "exited", problem: "connect_refused" })]));

    expect(entry !== undefined && activityMessage(t, entry)).toEqual({ text: t("terminal.rowProblem.refused"), framed: true });
  });

});
