import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { offlineCoverFor } from "./offlineCover";
import type { StreamLink } from "./streamLink";

const connected: TerminalSession = {
  id: "pelican-1", kind: "ssh", workspaceId: "default", alias: "pelican", title: "pelican",
  startedAt: "2026-12-08T00:00:00Z", state: "connected", problem: "", forwards: [],
};
const reconnecting: TerminalSession = {
  ...connected, state: "reconnecting",
  reconnect: { attempt: 2, limit: 5, retryAt: "2026-12-08T00:00:07Z", problem: "connection_lost" },
};
const live: StreamLink = { phase: "live" };

describe("ターミナルを覆う理由", () => {
  it("つながっているあいだは覆わない", () => {
    expect(offlineCoverFor(connected, live)).toBeNull();
  });

  it("画面とsshcエンジンのあいだが切れたら、次の再接続までの秒数と回数で覆う", () => {
    expect(offlineCoverFor(connected, { phase: "waiting", attempt: 3, seconds: 4 })).toEqual({ kind: "link-waiting", attempt: 3, seconds: 4 });
  });

  it("つなぎ直しているあいだも覆う", () => {
    expect(offlineCoverFor(connected, { phase: "connecting", attempt: 2 })).toEqual({ kind: "link-connecting", attempt: 2 });
  });

  it("初めてつなぐあいだは覆わない", () => {
    expect(offlineCoverFor(connected, { phase: "connecting", attempt: 1 })).toBeNull();
  });

  it("再試行を止めたあとは、止めたことで覆う", () => {
    expect(offlineCoverFor(connected, { phase: "stopped", gone: false })).toEqual({ kind: "link-stopped" });
  });

  it("sshcエンジンにセッションがもう無いときは、それで覆う", () => {
    expect(offlineCoverFor(connected, { phase: "stopped", gone: true })).toEqual({ kind: "link-gone" });
  });

  it("SSHの接続をつなぎ直しているあいだは覆う", () => {
    expect(offlineCoverFor(reconnecting, live)).toEqual({ kind: "reconnecting" });
  });

  it("画面とsshcエンジンのあいだも切れているときは、そちらを言う", () => {
    expect(offlineCoverFor(reconnecting, { phase: "waiting", attempt: 1, seconds: 1 })?.kind).toBe("link-waiting");
  });

  it("再接続の途中でパスワードを待っているときは覆わない", () => {
    expect(offlineCoverFor({ ...reconnecting, awaitingPrompt: true }, live)).toBeNull();
  });

  it("再接続の途中でホスト鍵の問いを待っているときは覆わない", () => {
    const question = { alias: "pelican", hostName: "pelican", keyType: "ssh-ed25519", fingerprint: "SHA256:example" };
    expect(offlineCoverFor({ ...reconnecting, hostKeyQuestion: question }, live)).toBeNull();
  });

  it("自動再接続をあきらめたあとも、切断されたことで覆ったままにする", () => {
    expect(offlineCoverFor(exited({ problem: "reconnect_exhausted", code: -1 }), live)).toEqual({ kind: "disconnected" });
    expect(offlineCoverFor(exited({ problem: "reconnect_failed", code: -1 }), live)).toEqual({ kind: "disconnected" });
  });

  it("再接続を止めたあとと、接続先が切ったあとも、切断されたことで覆う", () => {
    expect(offlineCoverFor(exited({ problem: "reconnect_stopped", code: -1 }), live)).toEqual({ kind: "disconnected" });
    expect(offlineCoverFor(exited({ code: -1, connectionLost: true }), live)).toEqual({ kind: "disconnected" });
  });

  it("接続を断られて終わったセッションは、つながらないことで覆い、切断されたとは言わない", () => {
    expect(offlineCoverFor(exited({ problem: "connect_refused", code: -1 }), live)).toEqual({ kind: "not-connected" });
    // 確認の要る理由で止めた自動再接続も、その理由で終わる。
    expect(offlineCoverFor(exited({ problem: "host_key_changed", code: 255 }), live)).toEqual({ kind: "not-connected" });
  });

  it("exit で終わったセッションも、終わったことで覆う", () => {
    expect(offlineCoverFor(exited({ code: 0 }), live)).toEqual({ kind: "ended" });
    const { alias: _alias, ...shell } = { ...exited({ code: 0 }), kind: "shell" as const };
    expect(offlineCoverFor(shell, live)).toEqual({ kind: "ended" });
  });

  it("終わったセッションは、画面とsshcエンジンのつながりより、終わったことを言う", () => {
    expect(offlineCoverFor(exited({ code: 255 }), { phase: "waiting", attempt: 1, seconds: 1 })).toEqual({ kind: "ended" });
    expect(offlineCoverFor(exited({ problem: "reconnect_exhausted", code: -1 }), { phase: "stopped", gone: false })).toEqual({ kind: "disconnected" });
  });

  it("覆っていたターミナルを［再接続］でつなぎ直しているあいだは、覆ったままにする", () => {
    const connecting: TerminalSession = { ...connected, state: "connecting" };
    expect(offlineCoverFor(connecting, live, { kind: "disconnected" })).toEqual({ kind: "connecting" });
    expect(offlineCoverFor(connecting, { phase: "connecting", attempt: 1 }, { kind: "connecting" })).toEqual({ kind: "connecting" });
  });

  it("初めてつなぐあいだと、つなぎ直しの途中でパスワードやホスト鍵を待つあいだは覆わない", () => {
    const connecting: TerminalSession = { ...connected, state: "connecting" };
    const question = { alias: "pelican", hostName: "pelican", keyType: "ssh-ed25519", fingerprint: "SHA256:example" };
    expect(offlineCoverFor(connecting, live)).toBeNull();
    expect(offlineCoverFor({ ...connecting, awaitingPrompt: true }, live, { kind: "connecting" })).toBeNull();
    expect(offlineCoverFor({ ...connecting, hostKeyQuestion: question }, live, { kind: "connecting" })).toBeNull();
  });
});

function exited({ problem = "", code, connectionLost }: { problem?: string; code: number; connectionLost?: boolean }): TerminalSession {
  return {
    ...connected, state: "exited", problem,
    exited: { code, signal: "", at: "2026-12-08T00:01:00Z", ...(connectionLost === undefined ? {} : { connectionLost }) },
  };
}
