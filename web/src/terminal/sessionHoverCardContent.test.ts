import { describe, expect, it } from "vitest";
import type { ProgramStatusRecord } from "../api/terminalProgramStatuses";
import type { TerminalSession } from "../api/terminalSessions";
import { translatorFor } from "../testing/translator";
import type { ActivitySession } from "./sessionActivity";
import { sessionHoverCardContent } from "./sessionHoverCardContent";

const t = translatorFor("en");
const changedAt = "2026-12-08T09:00:00Z";

function entry(overrides: Partial<TerminalSession>, place: Partial<Omit<ActivitySession, "session">> = {}): ActivitySession {
  return {
    session: { id: "s", kind: "ssh", alias: "mirage", workspaceId: "default", title: "mirage", startedAt: changedAt, state: "connected", problem: "", ...overrides },
    runTarget: null,
    workspaceName: "Main",
    unread: false,
    programStatus: null,
    ...place,
  };
}

function contentOf(shown: ActivitySession, records: ProgramStatusRecord[] = [], conversationId: string | null = null) {
  return sessionHoverCardContent({ t, entry: shown, sessionNumber: undefined, records, conversationId });
}

describe("sessionHoverCardContent", () => {
  it("書くのは、タイトル、接続名とワークスペース、作業フォルダ、プログラムの名前と状態と文の全部", () => {
    const message = "Reading src/terminal/SessionList.tsx and every file it imports, then running the unit tests";
    const content = contentOf(entry({
      presentation: { displayTitle: "mirage", titleSource: "connection", titlePinned: false, directory: "~/src/sshc" },
      programStatus: { state: "working", app: "claude", title: "Refactor", message, version: 4, changedAt },
    }));

    expect(content.title).toBe("mirage");
    expect(content.place).toBe("mirage · Main");
    expect(content.workingDirectory).toBe("~/src/sshc");
    expect(content.program).toEqual({ name: "claude", state: { text: "Working", tone: "text-accent" }, title: "Refactor", message, conversationId: null });
    expect(content.status).toBeNull();
  });

  it("Claude Code の会話の番号が読めていれば、プログラムの所からコピーできるよう持つ", () => {
    const conversation = "0f0e0d0c-1111-2222-3333-444455556666";
    const content = contentOf(entry({ programStatus: { state: "idle", app: "claude-code", version: 1, changedAt } }), [], conversation);

    expect(content.program?.conversationId).toBe(conversation);
  });

  it("シェルを残して依頼を終えた Claude Code は、行と同じく、完了と書く", () => {
    const main = { state: "working" as const, app: "claude-code", message: "1 shell still running", version: 3, changedAt };
    const content = contentOf(entry({ programStatus: main, mainProgramStatus: main }), [
      { id: "", status: main }, { id: "b1dwq77bw", status: { state: "working", app: "claude-code", title: "Dev server", version: 2, changedAt } },
    ]);

    expect(content.program).toMatchObject({ name: "Claude Code", state: { text: "Done" }, message: "1 shell still running" });
  });

  it("作業フォルダは、セッションの名前と同じく、sshc エンジンがホームの下を ~ にした形で書く", () => {
    const content = contentOf(entry({
      kind: "shell",
      workingDirectory: "/home/dev/src",
      presentation: { displayTitle: "build", titleSource: "user", titlePinned: true, program: "bash", directory: "~/src" },
    }));

    expect(content.workingDirectory).toBe("~/src");
  });

  it("sshc エンジンが画面に出すフォルダを決めていなければ、作業フォルダを書かない", () => {
    expect(contentOf(entry({ workingDirectory: "/home/dev/src" })).workingDirectory).toBeNull();
  });

  it("名乗った ID が製品のものなら、閉じる確認と同じ製品の名前で呼ぶ", () => {
    const content = contentOf(entry({ programStatus: { state: "working", app: "claude-code", version: 1, changedAt } }));

    expect(content.program?.name).toBe("Claude Code");
  });

  it("休んでいるプログラムも、名前と状態を書く", () => {
    const content = contentOf(entry({ programStatus: { state: "idle", app: "claude", version: 1, changedAt } }));

    expect(content.program?.state.text).toBe("Idle");
  });

  it("ほかのリモートセッションのセッションには、その接続名も書き、ローカルシェルでは同じ名前を2度書かない", () => {
    expect(contentOf(entry({}, { runTarget: "pelican" })).place).toBe("mirage · Main · pelican");
    expect(contentOf(entry({ kind: "shell", title: "zsh" }, { runTarget: "pelican" })).place).toBe("pelican · Main");
  });

  it("進み具合は OSC 9;4 を先に使い、無ければ OSC 7501 の数を使い、どちらも無ければ棒を出さない", () => {
    expect(contentOf(entry({
      programProgress: { state: "paused", percent: 30 },
      programStatus: { state: "working", progress: 80, version: 1, changedAt },
    })).progress).toEqual({ label: "Program progress (paused)", percent: 30, tone: "text-notice-ink" });
    expect(contentOf(entry({ programProgress: { state: "indeterminate" } })).progress?.percent).toBeNull();
    expect(contentOf(entry({ programStatus: { state: "working", progress: 80, version: 1, changedAt } })).progress?.percent).toBe(80);
    expect(contentOf(entry({ programStatus: { state: "working", version: 1, changedAt } })).progress).toBeNull();
  });

  it("つながっていないセッションは、プログラムの代わりに状態の文を書く", () => {
    const content = contentOf(entry({
      state: "exited",
      exited: { code: 1, signal: "", at: changedAt },
      programStatus: { state: "working", app: "claude", version: 1, changedAt },
      programProgress: { state: "normal", percent: 50 },
    }));

    expect(content.program).toBeNull();
    expect(content.progress).toBeNull();
    expect(content.status?.tone).toBe("text-danger");
  });

  it("まだ見ていない通知があるときだけ、通知の文を書く", () => {
    const lastNotification = { title: "Build", body: "Finished on dunlin", occurredAt: changedAt };
    expect(contentOf(entry({ lastNotification }, { unread: true })).notification).toContain("Finished on dunlin");
    expect(contentOf(entry({ lastNotification })).notification).toBeNull();
  });

  it("プログラムの子の記録（id にスラッシュのあるもの）を、名前、状態、文、進み具合で並べる", () => {
    const records: ProgramStatusRecord[] = [
      { id: "main", status: { state: "working", app: "claude", version: 1, changedAt } },
      { id: "main/explore", status: { state: "working", app: "claude", title: "Explore the repository", progress: 30, version: 2, changedAt } },
      { id: "main/review", status: { state: "blocked", kind: "permission", app: "claude", message: "Run npm test?", version: 3, changedAt } },
    ];
    const content = contentOf(entry({ programStatus: { state: "working", app: "claude", version: 3, changedAt } }), records);

    expect(content.children).toEqual([
      { id: "main/explore", name: "Explore the repository", state: { text: "Working", tone: "text-accent" }, message: null, progress: 30 },
      { id: "main/review", name: "review", state: { text: "Needs permission", tone: "text-notice-ink" }, message: "Run npm test?", progress: null },
    ]);
    expect(contentOf(entry({ state: "reconnecting" }), records).children).toEqual([]);
  });

  it("一覧の記録が子のものでも、上にはプログラムそのものの記録を出し、子は下に並べるだけにする", () => {
    const records: ProgramStatusRecord[] = [
      { id: "main", status: { state: "working", app: "claude", title: "Refactor", progress: 40, version: 1, changedAt } },
      { id: "main/explore", status: { state: "working", app: "claude", title: "Explore", progress: 60, version: 2, changedAt } },
    ];
    const content = contentOf(entry({ programStatus: records[1]!.status }), records);

    expect(content.program?.title).toBe("Refactor");
    expect(content.progress?.percent).toBe(40);
    expect(content.children.map((child) => child.name)).toEqual(["Explore"]);
  });
});
