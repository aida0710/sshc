import { beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapSession } from "./bootstrap";

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("bootstrapSession", () => {
  it("exchanges a valid fragment once and removes it from browser history", async () => {
    const replaceState = vi.fn();
    const bootstrap = "b".repeat(43);
    const csrfToken = "c".repeat(43);
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));

    const state = await bootstrapSession(
      { hash: `#bootstrap=${bootstrap}`, pathname: "/", search: "" },
      { replaceState },
      fetcher,
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith("/api/v1/session/bootstrap", expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      headers: expect.objectContaining({ "X-SSHC-Bootstrap": bootstrap }),
    }));
    expect(replaceState).toHaveBeenCalledWith(null, "", "/");
    expect(state.csrfToken).toBe(csrfToken);
    expect(window.sessionStorage.getItem("sshc.session.csrf")).toBe(csrfToken);
  });

  it("stores the browser enrolment returned by a one-time bootstrap", async () => {
    const browserToken = "r".repeat(43);
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken: "c".repeat(43), browserToken }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    await bootstrapSession(
      { hash: `#bootstrap=${"b".repeat(43)}`, pathname: "/", search: "" },
      { replaceState: vi.fn() },
      fetcher,
    );
    expect(window.localStorage.getItem("sshc.browser.registration.v1")).toBe(browserToken);
  });

  it("replaces an invalidated registration through the foreground handoff", async () => {
    const previous = "p".repeat(43);
    const replacement = "r".repeat(43);
    window.localStorage.setItem("sshc.browser.registration.v1", previous);
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken: "c".repeat(43), browserToken: replacement }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));

    await bootstrapSession(
      { hash: `#bootstrap=${"b".repeat(43)}`, pathname: "/", search: "" },
      { replaceState: vi.fn() },
      fetcher,
    );

    expect(fetcher).toHaveBeenCalledWith("/api/v1/session/bootstrap", expect.objectContaining({
      headers: expect.objectContaining({
        "X-SSHC-Bootstrap": "b".repeat(43),
        "X-SSHC-Browser": previous,
      }),
    }));
    expect(window.localStorage.getItem("sshc.browser.registration.v1")).toBe(replacement);
  });

  it.each([
    ["short", "#bootstrap=short", "invalid_bootstrap_fragment"],
    ["overlong", `#bootstrap=${"b".repeat(64)}`, "invalid_bootstrap_fragment"],
  ])("rejects a %s fragment before fetch", async (_name, hash, code) => {
    const fetcher = vi.fn();

    await expect(bootstrapSession(
      { hash, pathname: "/", search: "" },
      { replaceState: vi.fn() },
      fetcher,
    )).rejects.toThrow(code);

    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects a non-success response", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));

    await expect(bootstrapSession(
      { hash: `#bootstrap=${"b".repeat(43)}`, pathname: "/", search: "" },
      { replaceState: vi.fn() },
      fetcher,
    )).rejects.toThrow("bootstrap_rejected");
  });

  it("falls back to the browser registration when a used bootstrap link is reopened", async () => {
    window.localStorage.setItem("sshc.browser.registration.v1", "r".repeat(43));
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ csrfToken: "d".repeat(43), browserToken: "s".repeat(43) }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ));

    await expect(bootstrapSession(
      { hash: `#bootstrap=${"b".repeat(43)}`, pathname: "/", search: "" },
      { replaceState: vi.fn() },
      fetcher,
    )).resolves.toMatchObject({ csrfToken: "d".repeat(43) });
    expect(fetcher).toHaveBeenLastCalledWith("/api/v1/session/recover", expect.anything());
  });

  it("rejects a malformed response without persistent storage", async () => {
    const localSet = vi.spyOn(Storage.prototype, "setItem");
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken: "short" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));

    await expect(bootstrapSession(
      { hash: `#bootstrap=${"b".repeat(43)}`, pathname: "/", search: "" },
      { replaceState: vi.fn() },
      fetcher,
    )).rejects.toThrow("invalid_bootstrap_response");

    expect(localSet).not.toHaveBeenCalled();
    expect(window.localStorage).toHaveLength(0);
    expect(window.sessionStorage).toHaveLength(0);
  });
});

describe("a reload", () => {
  it("renews the token for the session the cookie already names", async () => {
    const replaceState = vi.fn();
    const oldToken = "c".repeat(43);
    const csrfToken = "d".repeat(43);
    window.sessionStorage.setItem("sshc.session.csrf", oldToken);
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));

    const state = await bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState }, fetcher);

    expect(fetcher).toHaveBeenCalledWith("/api/v1/session/renew", expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      headers: expect.objectContaining({ "X-SSHC-CSRF": oldToken }),
    }));
    expect(state.csrfToken).toBe(csrfToken);
    expect(window.sessionStorage.getItem("sshc.session.csrf")).toBe(csrfToken);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("forgets the stored token when a renewal answers with something that is not a session", async () => {
    window.sessionStorage.setItem("sshc.session.csrf", "c".repeat(43));
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken: "short" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));

    await expect(
      bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher),
    ).rejects.toThrow("invalid_bootstrap_response");
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("does not try cookie-only renewal when this port-origin has no token", async () => {
    const fetcher = vi.fn();

    await expect(
      bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher),
    ).rejects.toThrow("session_expired");

    expect(fetcher).not.toHaveBeenCalled();
  });

  it("recovers a new tab from the enrolled browser and keeps the rotated registration", async () => {
    const browserToken = "r".repeat(43);
    const rotatedToken = "s".repeat(43);
    const csrfToken = "d".repeat(43);
    window.localStorage.setItem("sshc.browser.registration.v1", browserToken);
    const fetcher = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ csrfToken, browserToken: rotatedToken }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));

    const state = await bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher);

    expect(fetcher).toHaveBeenCalledWith("/api/v1/session/recover", expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      headers: { "X-SSHC-Browser": browserToken },
    }));
    expect(state.csrfToken).toBe(csrfToken);
    // エンジンは、差し替えたトークンが保存されたと聞いてから、前のトークンを退役させる。
    expect(state.replacedRegistration).toBe(rotatedToken);
    expect(window.localStorage.getItem("sshc.browser.registration.v1")).toBe(rotatedToken);
  });

  it("lets the tabs of one browser recover one at a time, each with the registration the previous one stored", async () => {
    window.localStorage.setItem("sshc.browser.registration.v1", "r".repeat(43));
    let previous: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (_name: string, recover: () => Promise<unknown>) => {
        const turn = previous.then(recover);
        previous = turn;
        return turn;
      },
    };
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { locks }));
    const issued = ["s".repeat(43), "t".repeat(43)];
    const fetcher = vi.fn((_path: RequestInfo | URL, _init?: RequestInit) =>
      Promise.resolve(Response.json({ csrfToken: "d".repeat(43), browserToken: issued.shift() })));
    const openTab = () => bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher);

    await Promise.all([openTab(), openTab()]);
    vi.unstubAllGlobals();

    const presented = fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("X-SSHC-Browser"));
    expect(presented).toEqual(["r".repeat(43), "s".repeat(43)]);
  });

  it("drops a registration the engine refuses so the next reload asks for a fresh entrance", async () => {
    const browserToken = "r".repeat(43);
    window.localStorage.setItem("sshc.browser.registration.v1", browserToken);
    const fetcher = vi.fn().mockResolvedValue(new Response("", { status: 401 }));

    await expect(
      bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher),
    ).rejects.toThrow("session_expired");

    expect(fetcher).toHaveBeenCalledWith("/api/v1/session/recover", expect.objectContaining({
      headers: { "X-SSHC-Browser": browserToken },
    }));
    expect(window.localStorage.getItem("sshc.browser.registration.v1")).toBeNull();
  });

  it("空き容量が無くて入り直せないときは、理由を伝え、容量を空けたあとに使う登録を残す", async () => {
    const browserToken = "r".repeat(43);
    window.localStorage.setItem("sshc.browser.registration.v1", browserToken);
    const fetcher = vi.fn().mockResolvedValue(Response.json(
      { code: "browser_registration_storage_full", message: "request rejected" }, { status: 507 },
    ));

    await expect(
      bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher),
    ).rejects.toThrow("browser_registration_storage_full");

    expect(window.localStorage.getItem("sshc.browser.registration.v1")).toBe(browserToken);
  });

  it("falls back to browser recovery after an engine restart invalidates the cookie", async () => {
    window.sessionStorage.setItem("sshc.session.csrf", "c".repeat(43));
    window.localStorage.setItem("sshc.browser.registration.v1", "r".repeat(43));
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ csrfToken: "d".repeat(43) }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ));

    await expect(bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher))
      .resolves.toEqual({ csrfToken: "d".repeat(43) });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("says the session is gone when the cookie no longer names one", async () => {
    window.sessionStorage.setItem("sshc.session.csrf", "c".repeat(43));
    const fetcher = vi.fn().mockResolvedValue(new Response("", { status: 401 }));

    await expect(
      bootstrapSession({ hash: "", pathname: "/", search: "" }, { replaceState: vi.fn() }, fetcher),
    ).rejects.toThrow("session_expired");
    expect(window.sessionStorage).toHaveLength(0);
  });
});
