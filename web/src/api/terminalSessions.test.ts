import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./client";
import { terminalSessionsApi } from "./terminalSessions";
import { sentJson } from "../testing/requests";

const csrfToken = "c".repeat(43);


function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  apiClient.setCSRF(csrfToken);
});

afterEach(() => {
  apiClient.clear();
  vi.unstubAllGlobals();
});

describe("terminalSessionsApi terminal sessions", () => {
  const session = {
    id: "3f9c",
    kind: "shell",
    workspaceId: "default",
    title: "zsh",
    startedAt: "2026-08-13T09:00:00Z",
    state: "connected",
    problem: "",
  };

  it.each([
    { state: "normal", percent: 0 },
    { state: "normal", percent: 100 },
    { state: "error", percent: 40 },
    { state: "paused", percent: 40 },
    { state: "indeterminate" },
  ])("returns a session's program progress unchanged: %j", async (programProgress) => {
    const listing = { sessions: [{ ...session, programProgress }], maxSessions: 50 };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(listing)));

    await expect(terminalSessionsApi.terminalSessions()).resolves.toEqual(listing);
  });

  it.each([
    { state: "normal" },
    { state: "normal", percent: 101 },
    { state: "indeterminate", percent: 40 },
    { state: "none" },
    null,
  ])("rejects malformed program progress: %j", async (programProgress) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      sessions: [{ ...session, programProgress }], maxSessions: 50,
    })));

    await expect(terminalSessionsApi.terminalSessions()).rejects.toThrow("invalid_response");
  });

  it("opens a session and returns the single-use stream ticket", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(jsonResponse({ session, streamTicket: "one-time" }, 201));
    vi.stubGlobal("fetch", fetcher);

    await expect(
      terminalSessionsApi.openTerminalSession({ kind: "shell" }),
    ).resolves.toEqual({ session, streamTicket: "one-time" });

    const [path, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/terminal/sessions");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("X-SSHC-CSRF")).toBe(csrfToken);
    expect(new Headers(init.headers).get("X-SSHC-Action")).toBeNull();
  });

  it.each(["terminal_conversation_unavailable", "terminal_session_not_found"])("answers that a session has no conversation when the engine says %s", async (code) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ code, message: "request rejected" }, 404)));
    await expect(terminalSessionsApi.terminalSessionConversation("3f9c")).resolves.toBeNull();
  });

  it.each(["remote_engine_connect_failed", "remote_engine_unreachable", "remote_engine_not_running"])("fails, instead of answering that there is no conversation, when the engine could not be asked (%s)", async (code) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ code, message: "request rejected" }, 502)));
    await expect(terminalSessionsApi.terminalSessionConversation("3f9c")).rejects.toThrow();
  });

  it("binds a reconnect stream ticket to the browser's rendered byte cursor", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ streamTicket: "next" }, 201));
    vi.stubGlobal("fetch", fetcher);

    await expect(terminalSessionsApi.terminalStreamTicket("session id", 8192)).resolves.toEqual({
      streamTicket: "next",
    });

    const [path, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/terminal/sessions/session%20id/stream?cursor=8192");
    expect(init.method).toBe("POST");
  });

  it("reconnects an exited session without an action token", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ sessions: [session], maxSessions: 50 }, 200),
      );
    vi.stubGlobal("fetch", fetcher);

    await expect(
      terminalSessionsApi.reconnectTerminalSession("session id"),
    ).resolves.toEqual({ sessions: [session], maxSessions: 50 });

    const [path, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/terminal/sessions/session%20id/reconnect");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("X-SSHC-CSRF")).toBe(csrfToken);
    expect(new Headers(init.headers).get("X-SSHC-Action")).toBeNull();
  });

  it("starts and stops a temporary forward on one encoded session", async () => {
    const forwarded = {
      ...session,
      kind: "ssh",
      forwards: [
        {
          id: "pf-1",
          kind: "dynamic",
          listen: "127.0.0.1:1080",
          to: "",
          problem: "",
          temporary: true,
        },
      ],
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ sessions: [forwarded], maxSessions: 50 }, 201),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          sessions: [{ ...forwarded, forwards: [] }],
          maxSessions: 50,
        }),
      );
    vi.stubGlobal("fetch", fetcher);

    await terminalSessionsApi.startTerminalForward("session id", {
      kind: "dynamic",
      listenPort: 1080,
    });
    await terminalSessionsApi.stopTerminalForward("session id", "pf/1");

    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "/api/v1/terminal/sessions/session%20id/forwards",
    );
    expect(sentJson(fetcher.mock.calls[0]?.[1] as RequestInit)).toEqual({
      kind: "dynamic",
      listenPort: 1080,
    });
    expect(fetcher.mock.calls[1]?.[0]).toBe(
      "/api/v1/terminal/sessions/session%20id/forwards/pf%2F1",
    );
    expect((fetcher.mock.calls[1]?.[1] as RequestInit).method).toBe("DELETE");
  });

  it("asks the engine to start a forward that failed again", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(jsonResponse({ sessions: [session], maxSessions: 50 }));
    vi.stubGlobal("fetch", fetcher);

    await terminalSessionsApi.retryTerminalForward("session id", "pf/1");

    expect(fetcher.mock.calls[0]?.[0]).toBe("/api/v1/terminal/sessions/session%20id/forwards/pf%2F1/retry");
    expect((fetcher.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });

  it.each([
    { sessions: [{ ...session, kind: "telnet" }], maxSessions: 50 },
    { sessions: [{ ...session, id: 3 }], maxSessions: 50 },
    { sessions: [{ ...session, state: "lost" }], maxSessions: 50 },
    { sessions: [{ ...session, problem: 3 }], maxSessions: 50 },
    {
      sessions: [
        {
          ...session,
          progress: {
            phase: "waiting",
            alias: "edge",
            hostName: "edge",
            user: "ops",
            hop: 1,
            hops: 2,
          },
        },
      ],
      maxSessions: 50,
    },
    {
      sessions: [
        {
          ...session,
          progress: {
            phase: "authenticating",
            alias: "edge",
            hostName: "edge",
            user: "ops",
            hop: 3,
            hops: 2,
          },
        },
      ],
      maxSessions: 50,
    },
    {
      sessions: [
        {
          ...session,
          state: "reconnecting",
          reconnect: { attempt: 0, limit: 5, retryAt: "x", problem: "" },
        },
      ],
      maxSessions: 50,
    },
    {
      sessions: [{ ...session, exited: { code: "0", signal: "", at: "" } }],
      maxSessions: 50,
    },
    {
      sessions: [
        {
          ...session,
          forwards: [
            {
              id: "",
              kind: "remote",
              listen: "x",
              to: "y",
              problem: "",
              temporary: false,
            },
          ],
        },
      ],
      maxSessions: 50,
    },
    {
      sessions: [
        {
          ...session,
          forwards: [{ kind: "local", listen: "x", to: "y", problem: "" }],
        },
      ],
      maxSessions: 50,
    },
    { sessions: [], maxSessions: -1 },
    { sessions: {}, maxSessions: 50 },
  ])("rejects a malformed session list %#", async (body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));

    await expect(terminalSessionsApi.terminalSessions()).rejects.toThrow(
      "invalid_response",
    );
  });
});
