import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { translatorFor } from "../testing/translator";
import { exitedAbnormally, rowProblemText, sessionMarkerClass, sessionStateText, sessionStatusText, sessionStatusTone } from "./sessionStatus";


const base: TerminalSession = {
  id: "a", kind: "ssh", alias: "bastion", workspaceId: "default", title: "bastion", startedAt: "2026-10-28T09:00:00Z", state: "exited", problem: "",
};
const ended = (exited: NonNullable<TerminalSession["exited"]>): TerminalSession => ({ ...base, exited });

describe("a session that has ended", () => {
  it("counts a non-zero status, a signal and a lost connection as failures", () => {
    expect(exitedAbnormally(ended({ code: 0, signal: "", at: "" }))).toBe(false);
    expect(exitedAbnormally(ended({ code: 3, signal: "", at: "" }))).toBe(true);
    expect(exitedAbnormally(ended({ code: -1, signal: "SIGKILL", at: "" }))).toBe(true);
    expect(exitedAbnormally(ended({ code: -1, signal: "", at: "", connectionLost: true }))).toBe(true);
    expect(exitedAbnormally({ ...base, state: "connected" })).toBe(false);
  });

  it("counts a session that ended as soon as it opened as a failure, even with status 0", () => {
    const rightAway: TerminalSession = { ...ended({ code: 0, signal: "", at: "2026-10-28T09:00:00.120Z" }) };
    const ranAWhile: TerminalSession = { ...ended({ code: 0, signal: "", at: "2026-10-28T09:00:01Z" }) };
    const t = translatorFor("en");

    expect(exitedAbnormally(rightAway)).toBe(true);
    expect(sessionStatusText(t, rightAway)).toBe("exited right after opening");
    expect(exitedAbnormally(ranAWhile)).toBe(false);
    expect(sessionStatusText(t, ranAWhile)).toBe("exited 0");
    // The stream reports the exit before the list says when it happened.
    expect(exitedAbnormally(ended({ code: 0, signal: "", at: "" }))).toBe(false);
  });

  it("起動直後に終わったセッションは、終了コードが0以外でも起動直後と言い、コードも添える", () => {
    const loginRefused = ended({ code: 1, signal: "", at: "2026-10-28T09:00:00.120Z" });

    expect(sessionStatusText(translatorFor("ja"), loginRefused)).toBe("起動直後に終了（終了コード1）");
    expect(sessionStatusText(translatorFor("en"), loginRefused)).toBe("exited 1 right after opening");
  });

  it("接続できずに終わったセッションは、シェルが起動直後に終わったとは言わない", () => {
    const refused: TerminalSession = { ...ended({ code: 255, signal: "", at: "2026-10-28T09:00:00.120Z" }), problem: "connect_refused" };

    expect(sessionStateText(translatorFor("ja"), refused)).toBe("終了コード255");
  });

  it("marks a failure in red and a clean exit faintly", () => {
    const failed = ended({ code: 3, signal: "", at: "" });
    const clean = ended({ code: 0, signal: "", at: "" });

    expect(sessionMarkerClass(failed, false)).toBe("bg-danger");
    expect(sessionStatusTone(failed)).toBe("text-danger");
    expect(sessionMarkerClass(clean, false)).toBe("bg-ink-faint");
    expect(sessionStatusTone(clean)).toBe("text-ink-faint");
  });

  it("says the connection was lost instead of exit -1, and names a signal", () => {
    const t = translatorFor("en");
    expect(sessionStatusText(t, ended({ code: -1, signal: "", at: "", connectionLost: true }))).toBe("connection lost");
    expect(sessionStatusText(t, ended({ code: -1, signal: "SIGTERM", at: "" }))).toBe("ended by SIGTERM");
    expect(sessionStatusText(t, ended({ code: 3, signal: "", at: "" }))).toBe("exited 3");
  });
});

describe("sessionStateText", () => {
  const t = translatorFor("en");
  const base: TerminalSession = { id: "s", kind: "ssh", alias: "bastion", workspaceId: "default", title: "bastion", startedAt: "2026-10-30T00:00:00Z", state: "connected", problem: "" };

  it("says the state alone, leaving the reason to the rows that explain it", () => {
    const waiting: TerminalSession = { ...base, state: "reconnecting", problem: "reconnect_failed", reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-30T00:01:00Z", problem: "reconnect_failed" } };
    expect(sessionStateText(t, waiting)).toBe("reconnecting 2/5");
    const stopped: TerminalSession = { ...base, state: "exited", problem: "reconnect_stopped", exited: { code: -1, signal: "", at: "", connectionLost: true } };
    expect(sessionStateText(t, stopped)).toBe("connection lost");
  });

  it("says a reconnect waits for a typed answer, but leaves a host key question to its own notice", () => {
    const reconnect = { attempt: 4, limit: 5, retryAt: "2026-10-30T00:01:00Z", problem: "" };
    const typing: TerminalSession = { ...base, state: "reconnecting", reconnect, awaitingPrompt: true };
    expect(sessionStateText(t, typing)).toBe("reconnecting 4/5 · waiting for input");
    const hostKey: TerminalSession = { ...typing, hostKeyQuestion: { alias: "bastion", hostName: "bastion.example", keyType: "ssh-ed25519", fingerprint: "SHA256:x" } };
    expect(sessionStateText(t, hostKey)).toBe("reconnecting 4/5");
  });

  it("does not give the engine's unknown exit status as a status", () => {
    expect(sessionStateText(t, { ...base, state: "exited", exited: { code: -1, signal: "", at: "" } })).toBe("exited");
  });
});

describe("a session whose host key could not be saved to a known_hosts outside ~/.ssh", () => {
  const t = translatorFor("en");
  const refused: TerminalSession = { ...base, problem: "known_hosts_outside_workspace", exited: { code: -1, signal: "", at: "" } };

  it("gives the same short reason as a symlinked known_hosts, and says in full where to save the key", () => {
    expect(rowProblemText(t, refused.problem)).toBe(rowProblemText(t, "known_hosts_symlink"));
    for (const said of ["UserKnownHostsFile", "inside ~/.ssh", "connect once with ssh"]) {
      expect(sessionStatusText(t, refused)).toContain(said);
    }
  });
});
