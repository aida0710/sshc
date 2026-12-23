import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./client";
import { engineApiBase } from "./remoteEngines";
import { createVaultApi, vaultApi } from "./vault";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { sentJson } from "../testing/requests";
import { vaultStatus } from "../testing/vaultStatus";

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

describe("reportUserOperation", () => {
  it("tells the engine at the API's base, this machine's or a run target's", async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);

    await vaultApi.reportUserOperation();
    await createVaultApi(engineApiBase("r100")).reportUserOperation();

    expect(fetcher.mock.calls.map(([path, init]) => [(init as RequestInit).method, path])).toEqual([
      ["POST", "/api/v1/passwords/user-operation"],
      ["POST", "/api/v1/engines/r100/passwords/user-operation"],
    ]);
  });
});

describe("vaultApi vault format recovery", () => {
  const status = vaultStatus();

  it("requests the newest compatible backup with the supplied master password", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(status));
    vi.stubGlobal("fetch", fetcher);

    await expect(
      vaultApi.recoverCompatibleVault("master password"),
    ).resolves.toEqual(status);

    const [path, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/passwords/recover-compatible-backup");
    expect(sentJson(init)).toEqual({ passphrase: "master password" });
  });

  it("sends the explicit destructive acknowledgement when resetting", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(status));
    vi.stubGlobal("fetch", fetcher);

    await expect(
      vaultApi.resetUnsupportedVault("master password"),
    ).resolves.toEqual(status);

    const [path, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/v1/passwords/reset-unsupported");
    expect(sentJson(init)).toEqual({
      passphrase: "master password",
      acknowledged: true,
    });
  });
});

describe("vaultApi.passwordVault", () => {
  it("accepts dedicated key-passphrase subjects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(vaultStatus({ aliases: ["edge"], dedicatedKeyPassphrases: ["keys/id_edge"] })),
      ),
    );

    await expect(vaultApi.passwordVault()).resolves.toMatchObject({
      dedicatedKeyPassphrases: ["keys/id_edge"],
    });
  });

  it("accepts the safe version pair reported after a vault migration", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(vaultStatus({ migratedFromVersion: 4, migratedToVersion: 5 })),
      ),
    );

    await expect(vaultApi.passwordVault()).resolves.toMatchObject({
      migratedFromVersion: 4,
      migratedToVersion: 5,
    });
  });

  it.each([
    { migratedFromVersion: "4", migratedToVersion: 5 },
    { migratedFromVersion: 4, migratedToVersion: "5" },
  ])("rejects a malformed migration status", async (migration) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({ ...vaultStatus(), ...migration }),
      ),
    );

    await expect(vaultApi.passwordVault()).rejects.toThrow(
      "invalid_response",
    );
  });

  const { dedicatedKeyPassphrases: _omitted, ...withoutDedicatedKeyPassphrases } = vaultStatus();
  it.each([
    withoutDedicatedKeyPassphrases,
    { ...vaultStatus(), dedicatedKeyPassphrases: "keys/id_edge" },
    { ...vaultStatus(), dedicatedKeyPassphrases: [false] },
  ])("rejects a malformed dedicated key-passphrase status", async (body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body)));

    await expect(vaultApi.passwordVault()).rejects.toThrow(
      "invalid_response",
    );
  });
});

describe("マスターパスワードの変更", () => {
  const browserToken = "b".repeat(43);

  beforeEach(() => {
    window.localStorage.setItem(localStorageKeys.browserRegistration, browserToken);
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  function sentHeaders(fetcher: ReturnType<typeof vi.fn>): Headers {
    const [, init] = fetcher.mock.calls[0] as [string, RequestInit];
    return new Headers(init.headers);
  }

  it("クライアントのsshcエンジンには、このブラウザの登録トークンを添える", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ vault: vaultStatus() }));
    vi.stubGlobal("fetch", fetcher);

    await vaultApi.changeMasterPassword("current password", "next password");

    expect(sentHeaders(fetcher).get("X-SSHC-Browser")).toBe(browserToken);
  });

  it("リモートのsshcエンジンには、このブラウザの登録トークンを送らない", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ vault: vaultStatus() }));
    vi.stubGlobal("fetch", fetcher);

    await createVaultApi(engineApiBase("r100")).changeMasterPassword("current password", "next password");

    expect(sentHeaders(fetcher).has("X-SSHC-Browser")).toBe(false);
  });
});
