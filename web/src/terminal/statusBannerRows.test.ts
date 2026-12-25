import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { noticeSeverity, rowsSaidByCard, statusBannerRows } from "./statusBannerRows";

const live = { phase: "live" } as const;
const session: TerminalSession = {
  id: "s1", kind: "ssh", alias: "web-01", workspaceId: "default", title: "web-01", startedAt: "2026-11-02T09:00:00Z", state: "connected", problem: "",
};
const quiet = { problem: "", link: live, answersHostKey: true };

describe("rowsSaidByCard", () => {
  it("names the row of each card that says the same", () => {
    expect(rowsSaidByCard("host-key")).toEqual(["host-key"]);
    expect(rowsSaidByCard("resume-program")).toEqual(["resume-program"]);
  });

  it("leaves the strip whole for a card that only asks a question of its own", () => {
    expect(rowsSaidByCard("password-save")).toEqual([]);
    expect(rowsSaidByCard("notification-permission")).toEqual([]);
  });
});

describe("statusBannerRows", () => {
  it("has nothing to say for a session that works", () => {
    const rows = statusBannerRows({ ...quiet, session });
    expect(rows).toEqual([]);
    expect(noticeSeverity(rows)).toBeNull();
  });

  it("leaves an ended session and one the engine no longer has to the notice over the terminal", () => {
    const ended = (exited: NonNullable<TerminalSession["exited"]>, problem = ""): TerminalSession => ({ ...session, state: "exited", problem, exited });
    expect(statusBannerRows({ ...quiet, session: ended({ code: -1, signal: "", at: "2026-11-02T09:30:00Z" }, "reconnect_stopped") })).toEqual([]);
    expect(statusBannerRows({ ...quiet, session: ended({ code: 0, signal: "", at: "2026-11-02T09:30:00Z" }) })).toEqual([]);
    expect(statusBannerRows({ ...quiet, session, link: { phase: "stopped", gone: true } })).toEqual([]);
  });

  it("offers to continue the previous shell's program as a notice, not a failure", () => {
    const resuming: TerminalSession = { ...session, resume: { program: "Claude Code", command: "claude --continue" } };
    const rows = statusBannerRows({ ...quiet, session: resuming });
    expect(rows).toEqual(["resume-program"]);
    expect(noticeSeverity(rows)).toBe("notice");
  });

  it("asks about a host key only where a button can answer it", () => {
    const asking: TerminalSession = {
      ...session, state: "connecting",
      hostKeyQuestion: { alias: "web-01", hostName: "10.0.2.15", keyType: "ssh-ed25519", fingerprint: "SHA256:x" },
    };
    expect(statusBannerRows({ ...quiet, session: asking })).toEqual(["host-key"]);
    expect(statusBannerRows({ ...quiet, session: asking, answersHostKey: false })).toEqual([]);
  });

  it("is red while the connection is in trouble, and amber while the engine works on it or a question waits", () => {
    const rows = (shown: TerminalSession) => noticeSeverity(statusBannerRows({ ...quiet, session: shown }));
    expect(rows({ ...session, state: "reconnecting", awaitingPrompt: true })).toBe("notice");
    expect(rows({ ...session, problem: "connect_timed_out" })).toBe("danger");
  });

  it("leaves to the notice what a covered terminal waits for", () => {
    const reconnecting: TerminalSession = { ...session, state: "reconnecting" };
    expect(statusBannerRows({ ...quiet, session: reconnecting })).toEqual([]);
    expect(statusBannerRows({ ...quiet, session, link: { phase: "waiting", attempt: 2, seconds: 3 } })).toEqual([]);
    expect(statusBannerRows({ ...quiet, session, link: { phase: "stopped", gone: false } })).toEqual([]);
  });

  it("says nothing while the view attaches for the first time", () => {
    expect(statusBannerRows({ ...quiet, session, link: { phase: "connecting", attempt: 1 } })).toEqual([]);
  });

  it("says a reconnect that waits for a typed answer", () => {
    const awaiting: TerminalSession = { ...session, state: "reconnecting", awaitingPrompt: true };
    expect(statusBannerRows({ ...quiet, session: awaiting })).toEqual(["reconnecting"]);
  });
});
