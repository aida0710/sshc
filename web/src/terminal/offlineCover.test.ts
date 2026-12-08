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

  it("sshcエンジンにセッションがもう無いときは覆わない", () => {
    expect(offlineCoverFor(connected, { phase: "stopped", gone: true })).toBeNull();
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

  it("終わったセッションは覆わない", () => {
    const ended: TerminalSession = { ...connected, state: "exited", exited: { code: 255, signal: "", at: "2026-12-08T00:01:00Z" } };
    expect(offlineCoverFor(ended, { phase: "waiting", attempt: 1, seconds: 1 })).toBeNull();
  });
});
