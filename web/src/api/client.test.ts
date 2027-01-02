import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, whenRequestFailed, whenSessionEnded, whenSessionRefused, type SessionReentry } from "./client";

afterEach(() => {
  apiClient.clear();
  whenSessionEnded(null);
  whenSessionRefused(null);
  whenRequestFailed(null);
  vi.unstubAllGlobals();
});

describe("apiClient", () => {
  it("returns only a runtime-valid health response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: "ok", version: "0.1.0" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));

    await expect(apiClient.health()).resolves.toEqual({ status: "ok", version: "0.1.0" });
  });

  it("rejects malformed health payloads", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: "ok", version: "" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));

    await expect(apiClient.health()).rejects.toThrow("invalid_health_response");
  });

  it("adds the module-memory CSRF token to mutations", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetcher);
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate<{ ok: boolean }>("/api/v1/example", { method: "POST" }))
      .resolves.toEqual({ ok: true });

    const request = fetcher.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(request.headers).get("X-SSHC-CSRF")).toBe("c".repeat(43));
    expect(request.credentials).toBe("same-origin");
  });

  it("rejects mutations before a CSRF token is set", async () => {
    await expect(apiClient.mutate("/api/v1/example", { method: "POST" })).rejects.toThrow("csrf_unavailable");
  });

  it.each(["https://evil.example/api/v1/example", "//evil.example/api/v1/example"])(
    "rejects a cross-origin mutation without calling fetch: %s",
    async (path) => {
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      apiClient.setCSRF("c".repeat(43));

      await expect(apiClient.mutate(path, { method: "POST" })).rejects.toThrow("cross_origin_api_mutation");

      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("ends the session on a rejected CSRF token without asking the engine to renew it", async () => {
    const ended = vi.fn();
    whenSessionEnded(ended);
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "invalid_csrf", message: "request rejected" }),
      { status: 403, headers: { "Content-Type": "application/problem+json" } },
    ));
    vi.stubGlobal("fetch", fetcher);
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate("/api/v1/example", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: "kept" }),
    })).rejects.toMatchObject({ code: "invalid_csrf" });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls.map(([path]) => path)).not.toContain("/api/v1/session/renew");
    expect(ended).toHaveBeenCalledTimes(1);
    await expect(apiClient.read("/api/v1/example")).rejects.toThrow("csrf_unavailable");
  });

  it("announces the end of the session once when concurrent requests are rejected for CSRF", async () => {
    const ended = vi.fn();
    whenSessionEnded(ended);
    const fetcher = vi.fn(() => Promise.resolve(new Response(
      JSON.stringify({ code: "invalid_csrf", message: "request rejected" }),
      { status: 403, headers: { "Content-Type": "application/problem+json" } },
    )));
    vi.stubGlobal("fetch", fetcher);
    apiClient.setCSRF("c".repeat(43));

    const results = await Promise.allSettled([
      apiClient.read("/api/v1/one"),
      apiClient.read("/api/v1/two"),
    ]);

    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("announces an invalid session and clears its token", async () => {
    const ended = vi.fn();
    whenSessionEnded(ended);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "invalid_session", message: "request rejected" }),
      { status: 401, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/example")).rejects.toMatchObject({ code: "invalid_session" });

    expect(ended).toHaveBeenCalledTimes(1);
    await expect(apiClient.read("/api/v1/example")).rejects.toThrow("csrf_unavailable");
  });

  // エンジンが再起動すると、開いているタブの Cookie と CSRF のトークンは、次の要求で断られる。
  function answerOnlyTo(token: string, code: string, status: number) {
    return vi.fn((_path: string, init: RequestInit) => Promise.resolve(
      new Headers(init.headers).get("X-SSHC-CSRF") === token
        ? new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify({ code, message: "request rejected" }), { status, headers: { "Content-Type": "application/problem+json" } }),
    ));
  }

  it.each([["session_required", 401], ["invalid_session", 401], ["invalid_csrf", 403]])(
    "enters again and sends the refused request once more when the session is gone (%s)",
    async (code, status) => {
      const ended = vi.fn();
      whenSessionEnded(ended);
      const reenter = vi.fn((): Promise<SessionReentry> => Promise.resolve({ csrfToken: "n".repeat(43) }));
      whenSessionRefused(reenter);
      const fetcher = answerOnlyTo("n".repeat(43), code, status);
      vi.stubGlobal("fetch", fetcher);
      apiClient.setCSRF("c".repeat(43));

      await expect(apiClient.mutate("/api/v1/example", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: "kept" }),
      })).resolves.toEqual({ ok: true });

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(fetcher.mock.calls[1]?.[1].body).toBe(JSON.stringify({ value: "kept" }));
      expect(reenter).toHaveBeenCalledTimes(1);
      expect(ended).not.toHaveBeenCalled();
    },
  );

  it("enters again once for the requests refused at the same time", async () => {
    const reenter = vi.fn((): Promise<SessionReentry> => Promise.resolve({ csrfToken: "n".repeat(43) }));
    whenSessionRefused(reenter);
    vi.stubGlobal("fetch", answerOnlyTo("n".repeat(43), "invalid_session", 401));
    apiClient.setCSRF("c".repeat(43));

    await expect(Promise.all([apiClient.mutate("/api/v1/one", { method: "POST" }), apiClient.mutate("/api/v1/two", { method: "POST" })]))
      .resolves.toEqual([{ ok: true }, { ok: true }]);

    expect(reenter).toHaveBeenCalledTimes(1);
  });

  it("ends the session when the engine refuses again after entering", async () => {
    const ended = vi.fn();
    whenSessionEnded(ended);
    const reenter = vi.fn((): Promise<SessionReentry> => Promise.resolve({ csrfToken: "n".repeat(43) }));
    whenSessionRefused(reenter);
    const fetcher = answerOnlyTo("never", "invalid_session", 401);
    vi.stubGlobal("fetch", fetcher);
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/example")).rejects.toMatchObject({ code: "invalid_session" });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(reenter).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith({});
  });

  it("keeps the session for the next request when the engine cannot be reached to enter again", async () => {
    const ended = vi.fn();
    whenSessionEnded(ended);
    const reenter = vi.fn((): Promise<SessionReentry> => Promise.resolve({ csrfToken: "n".repeat(43) }));
    reenter.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    whenSessionRefused(reenter);
    vi.stubGlobal("fetch", answerOnlyTo("n".repeat(43), "invalid_session", 401));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate("/api/v1/example", { method: "POST" })).rejects.toThrow("Failed to fetch");
    expect(ended).not.toHaveBeenCalled();
    await expect(apiClient.mutate("/api/v1/example", { method: "POST" })).resolves.toEqual({ ok: true });
  });

  it("reports the final API failure without exposing query parameters", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "sftp_failed", message: "request rejected", detail: "connection closed" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/sftp/files?alias=private-host&path=%2Fsecret"))
      .rejects.toMatchObject({ code: "sftp_failed" });

    expect(diagnostic).toHaveBeenCalledWith({
      code: "sftp_failed",
      status: 502,
      method: "GET",
      path: "/api/v1/sftp/files",
      detail: "connection closed",
    });
  });

  it("leaves SFTP connection failures to the SFTP panel", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "sftp_failed", message: "request rejected" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/sftp/mirage/entries?path=%2F", {
      locallyHandledCodes: ["sftp_failed"],
    }))
      .rejects.toMatchObject({ code: "sftp_failed" });

    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("leaves run-target engine failures to the run-target screens", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "remote_engine_not_running", message: "request rejected" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/engines/r100/terminal/sessions"))
      .rejects.toMatchObject({ code: "remote_engine_not_running" });

    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("leaves locally handled mutation failures to the operation panel", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "bucket_unreachable", message: "request rejected" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate("/api/v1/sync/pull", {
      method: "POST",
      body: JSON.stringify({ apply: true, resolve: "remote" }),
    }, {
      locallyHandledCodes: ["bucket_unreachable"],
    })).rejects.toMatchObject({ code: "bucket_unreachable" });

    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("accepts a successful OpenAPI no-content mutation without parsing JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate<void>("/api/v1/sftp/transfers/finished", { method: "DELETE" }))
      .resolves.toBeUndefined();
  });

  it("reports network failure using fixed safe diagnostics", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed for secret URL")));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate("/api/v1/sync/push?access_key=secret", {
      method: "POST",
      body: JSON.stringify({ secret: "not reported" }),
    })).rejects.toThrow("fetch failed");

    expect(diagnostic).toHaveBeenCalledWith({
      code: "network_request_failed",
      status: 0,
      method: "POST",
      path: "/api/v1/sync/push",
    });
  });

  it("says nothing about a mutation its caller cancelled while it was being sent", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn((_path: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
    })));
    apiClient.setCSRF("c".repeat(43));
    const controller = new AbortController();

    const sending = apiClient.mutate("/api/v1/example", { method: "POST", signal: controller.signal });
    controller.abort();

    await expect(sending).rejects.toMatchObject({ name: "AbortError" });
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("leaves a network failure to the screen that declares it handles one", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.mutate("/api/v1/update/check", { method: "POST" }, {
      locallyHandledCodes: ["network_request_failed"],
    })).rejects.toThrow("fetch failed");

    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("reports failed raw responses used by streaming APIs", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "download_failed", message: "request rejected" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    const response = await apiClient.send("/api/v1/sftp/download?path=%2Fprivate", { method: "GET" });

    expect(response.status).toBe(502);
    expect(diagnostic).toHaveBeenCalledWith({
      code: "download_failed",
      status: 502,
      method: "GET",
      path: "/api/v1/sftp/download",
    });
  });

  it("does not report session lifecycle responses as operation failures", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "invalid_session", message: "request rejected" }),
      { status: 401, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/example")).rejects.toMatchObject({ code: "invalid_session" });
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it.each(["workspace_busy", "workspace_pending_transaction"])(
    "reports a workspace refusal no screen explains even though it is a 409 (%s)",
    async (code) => {
      const diagnostic = vi.fn();
      whenRequestFailed(diagnostic);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
        JSON.stringify({ code, message: "request rejected", detail: "fixed detail" }),
        { status: 409, headers: { "Content-Type": "application/problem+json" } },
      )));
      apiClient.setCSRF("c".repeat(43));

      await expect(apiClient.mutate("/api/v1/config/save", { method: "POST", body: "{}" }))
        .rejects.toMatchObject({ code });

      expect(diagnostic).toHaveBeenCalledWith({
        code, status: 409, method: "POST", path: "/api/v1/config/save", detail: "fixed detail",
      });
    },
  );

  it.each([
    [409, "sync_remote_moved"],
    [502, "update_check_failed"],
  ])("leaves expected or background failures to their local UI (%i %s)", async (status, code) => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code, message: "request rejected" }),
      { status, headers: { "Content-Type": "application/problem+json" } },
    )));
    apiClient.setCSRF("c".repeat(43));

    await expect(apiClient.read("/api/v1/example")).rejects.toMatchObject({ code });
    expect(diagnostic).not.toHaveBeenCalled();
  });
});
