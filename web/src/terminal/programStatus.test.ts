import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { translatorFor } from "../testing/translator";
import { programStatusText, rowProgramStatus, type ProgramStatus } from "./programStatus";

const t = translatorFor("en");

function sessionWith(programStatus: ProgramStatus | undefined, overrides: Partial<TerminalSession> = {}): TerminalSession {
  return {
    id: "s", kind: "shell", workspaceId: "default", title: "claude", startedAt: "2026-10-29T09:00:00Z", state: "connected", problem: "",
    ...(programStatus === undefined ? {} : { programStatus }),
    ...overrides,
  };
}

describe("rowProgramStatus", () => {
  it("shows working and blocked for as long as they last, even once seen", () => {
    for (const state of ["working", "blocked"] as const) {
      expect(rowProgramStatus(sessionWith({ state, version: 3, changedAt: "2026-12-08T09:00:00Z" }), new Map([["s", 3]]))?.state).toBe(state);
    }
  });

  it("shows a done or failed result only until the session has been on screen since it came", () => {
    for (const state of ["done", "error"] as const) {
      const session = sessionWith({ state, version: 4, changedAt: "2026-12-08T09:00:00Z" });
      expect(rowProgramStatus(session, new Map())?.state).toBe(state);
      expect(rowProgramStatus(session, new Map([["s", 3]]))?.state).toBe(state);
      expect(rowProgramStatus(session, new Map([["s", 4]]))).toBeNull();
    }
  });

  it("shows nothing for an idle program", () => {
    expect(rowProgramStatus(sessionWith({ state: "idle", version: 1, changedAt: "2026-12-08T09:00:00Z" }), new Map())).toBeNull();
  });

  it("leaves the row to the connection while it reconnects, has a problem or has ended", () => {
    const blocked: ProgramStatus = { state: "blocked", version: 1, changedAt: "2026-12-08T09:00:00Z" };
    expect(rowProgramStatus(sessionWith(blocked, { state: "reconnecting" }), new Map())).toBeNull();
    expect(rowProgramStatus(sessionWith(blocked, { problem: "transport_lost" }), new Map())).toBeNull();
    expect(rowProgramStatus(sessionWith(blocked, { state: "exited", exited: { code: 0, signal: "", at: "2026-10-29T09:01:00Z" } }), new Map())).toBeNull();
  });
});

describe("バックグラウンドのものを残した Claude Code の行", () => {
  const changedAt = "2026-12-08T09:00:00Z";
  // childWorking は、Claude Code がバックグラウンドで動かしたものの記録である。
  const childWorking: ProgramStatus = { state: "working", app: "claude-code", title: "Dev server", version: 4, changedAt };
  const claudeCode = (state: ProgramStatus["state"], more: Partial<ProgramStatus> = {}): ProgramStatus => ({ state, app: "claude-code", version: 5, changedAt, ...more });
  const rowOf = (programStatus: ProgramStatus, mainProgramStatus: ProgramStatus, seen = new Map<string, number>()) => rowProgramStatus(sessionWith(programStatus, { mainProgramStatus }), seen);

  it.each(["1 shell still running", "2 shells still running"])("返事を終えて、シェルだけが残っている（%s）と、完了として出し、見たら消す", (message) => {
    const main = claudeCode("working", { message });
    expect(rowOf(main, main)).toMatchObject({ state: "done", message });
    expect(rowOf(main, main, new Map([["s", 5]]))).toBeNull();
  });

  it("作業を止めて、シェルだけが残っていると、何も出さない", () => {
    expect(rowOf(childWorking, claudeCode("idle"))).toBeNull();
  });

  it("シェルを残したまま次の依頼も終えると、完了として出す", () => {
    expect(rowOf(childWorking, claudeCode("done"))?.state).toBe("done");
  });

  it("エージェントが残っているあいだは、作業中のままにする", () => {
    const main = claudeCode("working");
    expect(rowOf(main, main)?.state).toBe("working");
    expect(rowOf({ ...childWorking, version: 6 }, main)?.state).toBe("working");
  });

  it("ツールの説明がたまたま同じ言葉で終わっていても、作業中のままにする", () => {
    const main = claudeCode("working", { message: "Checking that the server is still running" });
    expect(rowOf(main, main)?.state).toBe("working");
  });

  it("バックグラウンドのものが許可を待っていれば、待っていることを出す", () => {
    const blocked = claudeCode("blocked", { kind: "permission" });
    expect(rowOf(blocked, blocked)?.state).toBe("blocked");
  });

  it("Claude Code でないプログラムの行は、子の記録の作業中も出す", () => {
    expect(rowOf({ ...childWorking, app: "codex" }, { ...claudeCode("idle"), app: "codex" })?.state).toBe("working");
  });
});

describe("programStatusText", () => {
  it("says what is awaited, then what the program said", () => {
    expect(programStatusText(t, { state: "blocked", kind: "permission", message: "Run rm -rf build?", version: 1, changedAt: "2026-12-08T09:00:00Z" })).toBe("Needs permission · Run rm -rf build?");
    expect(programStatusText(t, { state: "blocked", version: 1, changedAt: "2026-12-08T09:00:00Z" })).toBe("Waiting for you");
  });

  it("gives the progress while working, and the title when there is no message", () => {
    expect(programStatusText(t, { state: "working", progress: 40, title: "docs", version: 1, changedAt: "2026-12-08T09:00:00Z" })).toBe("Working 40% · docs");
    expect(programStatusText(t, { state: "error", message: "rsync failed", title: "deploy", version: 1, changedAt: "2026-12-08T09:00:00Z" })).toBe("Failed · rsync failed");
  });
});
