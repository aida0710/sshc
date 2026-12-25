import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { terminalNoticeFor } from "./terminalNotice";

const live = { phase: "live" } as const;
const session: TerminalSession = {
  id: "s1", kind: "ssh", alias: "web-01", workspaceId: "default", title: "web-01", startedAt: "2026-11-02T09:00:00Z", state: "connected", problem: "",
};
const ended = (exited: NonNullable<TerminalSession["exited"]>, problem = ""): TerminalSession => ({ ...session, state: "exited", problem, exited });

describe("terminalNoticeFor", () => {
  it("shows no card while the session works", () => {
    expect(terminalNoticeFor(session, live)).toBeNull();
  });

  it("has no card for an ended session, whose notice over the terminal says why and what to do", () => {
    expect(terminalNoticeFor(ended({ code: 0, signal: "", at: "2026-11-02T09:30:00Z" }), live)).toBeNull();
    expect(terminalNoticeFor(ended({ code: -1, signal: "", at: "2026-11-02T09:30:00Z", connectionLost: true }), live)).toBeNull();
    expect(terminalNoticeFor(ended({ code: 3, signal: "", at: "2026-11-02T09:30:00Z" }), live)).toBeNull();
    expect(terminalNoticeFor(ended({ code: -1, signal: "", at: "2026-11-02T09:30:00Z" }, "reconnect_stopped"), live)).toBeNull();
  });

  it("has no card while an automatic reconnect covers the terminal", () => {
    const reconnecting: TerminalSession = {
      ...session, state: "reconnecting", reconnect: { attempt: 1, limit: 5, retryAt: "2026-11-02T09:31:00Z", problem: "reconnect_failed" },
    };
    expect(terminalNoticeFor(reconnecting, live)).toBeNull();
  });

  it("asks about an unknown host key while connecting, once per key", () => {
    const asking = (fingerprint: string): TerminalSession => ({
      ...session, state: "connecting",
      hostKeyQuestion: { alias: "bastion", hostName: "192.0.2.10", keyType: "ssh-ed25519", fingerprint },
    });
    expect(terminalNoticeFor(asking("SHA256:first"), live)?.kind).toBe("host-key");
    // With ProxyJump the next hop may ask about its own key: a card hidden for the first one shows for it.
    expect(terminalNoticeFor(asking("SHA256:first"), live)?.key).not.toBe(terminalNoticeFor(asking("SHA256:second"), live)?.key);
  });

  it("asks for the notification permission only when nothing about the session comes first", () => {
    expect(terminalNoticeFor(session, live, true)?.kind).toBe("notification-permission");
    const lost = ended({ code: -1, signal: "", at: "2026-11-02T09:30:00Z", connectionLost: true });
    expect(terminalNoticeFor(lost, live, true)).toBeNull();
  });

  it("asks about a typed password in a session that works, after what stops it working", () => {
    const asking: TerminalSession = { ...session, passwordSaveQuestion: true };
    expect(terminalNoticeFor(asking, live)?.kind).toBe("password-save");
    expect(terminalNoticeFor(asking, { phase: "stopped", gone: false })).toBeNull();
    expect(terminalNoticeFor({ ...asking, state: "reconnecting" }, live)).toBeNull();
    expect(terminalNoticeFor(asking, live, true)?.kind).toBe("password-save");
  });

  it("has no card for the link to the engine, whose notice or strip says it", () => {
    expect(terminalNoticeFor(session, { phase: "waiting", attempt: 2, seconds: 3 })).toBeNull();
    expect(terminalNoticeFor(session, { phase: "stopped", gone: false })).toBeNull();
    expect(terminalNoticeFor(session, { phase: "stopped", gone: true })).toBeNull();
  });
});
