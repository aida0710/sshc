import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { noticeSeverity, rowsSaidByCard, statusBannerRows } from "./statusBannerRows";

const live = { phase: "live" } as const;
const session: TerminalSession = {
  id: "s1", kind: "ssh", alias: "web-01", workspaceId: "default", title: "web-01", startedAt: "2026-11-02T09:00:00Z", state: "connected", problem: "",
};
const quiet = { problem: "", link: live, reconnectFailed: false, answersHostKey: true };

describe("rowsSaidByCard", () => {
  it("names the row of each card that says the same", () => {
    expect(rowsSaidByCard("host-key")).toEqual(["host-key"]);
    expect(rowsSaidByCard("resume-program")).toEqual(["resume-program"]);
  });

  it("counts a failed reconnect as said by the card of the ended session, whose body it is", () => {
    expect(rowsSaidByCard("ended")).toEqual(["ended", "reconnect-failed"]);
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
    expect(noticeSeverity(rows, { session, link: live })).toBeNull();
  });

  it("says an ended session's reason once, in its ended row", () => {
    const ended: TerminalSession = { ...session, state: "exited", problem: "reconnect_stopped", exited: { code: -1, signal: "", at: "2026-11-02T09:30:00Z" } };
    expect(statusBannerRows({ ...quiet, session: ended })).toEqual(["ended"]);
  });

  it("offers to continue the previous shell's program as a notice, not a failure", () => {
    const resuming: TerminalSession = { ...session, resume: { program: "Claude Code", command: "claude --continue" } };
    const rows = statusBannerRows({ ...quiet, session: resuming });
    expect(rows).toEqual(["resume-program"]);
    expect(noticeSeverity(rows, { session: resuming, link: live })).toBe("notice");
  });

  it("asks about a host key only where a button can answer it", () => {
    const asking: TerminalSession = {
      ...session, state: "connecting",
      hostKeyQuestion: { alias: "web-01", hostName: "10.0.2.15", keyType: "ssh-ed25519", fingerprint: "SHA256:x" },
    };
    expect(statusBannerRows({ ...quiet, session: asking })).toEqual(["host-key"]);
    expect(statusBannerRows({ ...quiet, session: asking, answersHostKey: false })).toEqual([]);
  });

  it("is red once something ended or failed, and amber while the engine works on it or a question waits", () => {
    const reconnecting: TerminalSession = { ...session, state: "reconnecting" };
    const rows = (shown: TerminalSession, link: typeof quiet.link | { phase: "stopped"; gone: boolean } = live) =>
      noticeSeverity(statusBannerRows({ ...quiet, session: shown, link }), { session: shown, link });
    expect(rows({ ...reconnecting, awaitingPrompt: true })).toBe("notice");
    expect(rows(session, { phase: "stopped", gone: true })).toBe("danger");
    expect(rows({ ...session, state: "exited", exited: { code: 0, signal: "", at: "2026-11-02T09:30:00Z" } })).toBe("notice");
    expect(rows({ ...session, state: "exited", exited: { code: 3, signal: "", at: "2026-11-02T09:30:00Z" } })).toBe("danger");
  });

  it("leaves to the pill what a covered terminal waits for", () => {
    const reconnecting: TerminalSession = { ...session, state: "reconnecting" };
    expect(statusBannerRows({ ...quiet, session: reconnecting })).toEqual([]);
    expect(statusBannerRows({ ...quiet, session, link: { phase: "waiting", attempt: 2, seconds: 3 } })).toEqual([]);
    expect(statusBannerRows({ ...quiet, session, link: { phase: "stopped", gone: false } })).toEqual([]);
  });

  it("says nothing while the view attaches for the first time", () => {
    expect(statusBannerRows({ ...quiet, session, link: { phase: "connecting", attempt: 1 } })).toEqual([]);
  });

  it("says a reconnect that waits for a typed answer, and a session the engine no longer has", () => {
    const awaiting: TerminalSession = { ...session, state: "reconnecting", awaitingPrompt: true };
    expect(statusBannerRows({ ...quiet, session: awaiting })).toEqual(["reconnecting"]);
    expect(statusBannerRows({ ...quiet, session, link: { phase: "stopped", gone: true } })).toEqual(["link"]);
  });
});
