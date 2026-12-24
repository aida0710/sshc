import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { reportUnsavedInput } from "../routing/draftsAcrossLock";
import { vaultStatus } from "../testing/vaultStatus";
import { composerDraftOf, keepComposerDraft } from "../terminal/composerDrafts";
import { localStorageKeys } from "../ui/browserStorageKeys";
import type { SessionState } from "./bootstrap";
import { useAppSession } from "./useAppSession";

const csrfToken = "c".repeat(43);

afterEach(() => {
  apiClient.clear();
  vi.unstubAllGlobals();
  localStorage.clear();
});

// restartedEngine は、再起動して前のセッションを忘れたエンジンである。recover には、渡された答えを返す。
function restartedEngine(recover: () => Response) {
  const renewed = "n".repeat(43);
  return vi.fn((path: string, init?: RequestInit) => {
    if (path === "/api/v1/session/recover") return Promise.resolve(recover());
    if (new Headers(init?.headers).get("X-SSHC-CSRF") === renewed) return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(Response.json({ code: "invalid_session", message: "request rejected" }, { status: 401 }));
  });
}

async function openReadyApp(entered: SessionState = { csrfToken }) {
  const sources = {
    bootstrap: () => Promise.resolve(entered),
    health: () => Promise.resolve({ status: "ok" as const, version: "0.1.0" }),
    vault: () => Promise.resolve(vaultStatus()),
  };
  const { result } = renderHook(() => useAppSession(sources));
  await waitFor(() => expect(result.current.state).toBe("ready"));
  return result;
}

function clearTransfers() {
  return apiClient.mutate<void>("/api/v1/sftp/transfers/finished", { method: "DELETE" });
}

// halfWritten は、チャットの入力欄に書きかけた文の持ち主である。
const halfWritten = { runTarget: null, sessionId: "s1" };

describe("useAppSession", () => {
  it("Vaultをロックすると、チャットの書きかけの文を消す", async () => {
    const app = await openReadyApp();
    keepComposerDraft(halfWritten, "テストを足して");

    act(() => app.current.lock());

    expect(composerDraftOf(halfWritten)).toBe("");
  });

  it("ロックされたまま読み込み直しても、チャットの書きかけの文を残さない", async () => {
    keepComposerDraft(halfWritten, "テストを足して");
    const sources = {
      bootstrap: () => Promise.resolve({ csrfToken }),
      health: () => Promise.resolve({ status: "ok" as const, version: "0.1.0" }),
      vault: () => Promise.resolve(vaultStatus({ unlocked: false })),
    };
    const { result } = renderHook(() => useAppSession(sources));
    await waitFor(() => expect(result.current.state).toBe("locked"));

    expect(composerDraftOf(halfWritten)).toBe("");
  });

  it("ロックされていなければ、読み込み直してもチャットの書きかけの文が残っている", async () => {
    keepComposerDraft(halfWritten, "テストを足して");
    await openReadyApp();

    expect(composerDraftOf(halfWritten)).toBe("テストを足して");
  });

  it("セッションが終わると、チャットの書きかけの文を消す", async () => {
    vi.stubGlobal("fetch", restartedEngine(() => Response.json({ code: "invalid_browser_registration", message: "request rejected" }, { status: 401 })));
    const app = await openReadyApp();
    keepComposerDraft(halfWritten, "テストを足して");

    await act(() => clearTransfers().catch(() => undefined));

    expect(app.current.state).toBe("session-ended");
    expect(composerDraftOf(halfWritten)).toBe("");
  });

  it("このブラウザを登録できないまま入ったことを、ロックを解除してアプリを開いたときに一度だけ知らせる", async () => {
    const sources = {
      bootstrap: () => Promise.resolve({ csrfToken, registrationFailure: "browser_registration_storage_full" }),
      health: () => Promise.resolve({ status: "ok" as const, version: "0.1.0" }),
      vault: () => Promise.resolve(vaultStatus({ unlocked: false })),
    };
    const { result } = renderHook(() => useAppSession(sources));
    await waitFor(() => expect(result.current.state).toBe("locked"));
    expect(result.current.requestFailure).toBeNull();

    act(() => result.current.openVault(vaultStatus()));
    expect(result.current.requestFailure?.code).toBe("browser_registration_storage_full");

    act(() => result.current.clearRequestFailure());
    act(() => result.current.lock());
    act(() => result.current.openVault(vaultStatus()));
    expect(result.current.requestFailure).toBeNull();
  });

  it("登録で入ったときに受け取った登録は、ページを閉じるときに、保存し終えたとエンジンに伝える", async () => {
    const replacedRegistration = "s".repeat(43);
    localStorage.setItem(localStorageKeys.browserRegistration, replacedRegistration);
    const fetcher = vi.fn((_path: string, _init?: RequestInit) => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", fetcher);
    await openReadyApp({ csrfToken, replacedRegistration });

    window.dispatchEvent(new Event("pagehide"));

    const [path, init] = fetcher.mock.lastCall!;
    expect(path).toBe("/api/v1/session/confirm-registration");
    expect(new Headers(init?.headers).get("X-SSHC-Browser")).toBe(replacedRegistration);
  });

  it("ロックすると、残せずに消えた入力を伝え、次のロックでは数え直す", async () => {
    const app = await openReadyApp();
    reportUnsavedInput("vpn", { draft: null, leftOut: "changes" });
    act(() => app.current.lock());
    expect(app.current.discardedByLock).toBe("changes");

    reportUnsavedInput("vpn", null);
    act(() => app.current.openVault(vaultStatus()));
    act(() => app.current.lock());
    expect(app.current.discardedByLock).toBe("nothing");
  });

  it("開いていないセッションの書きかけの文がロックで消えたときも、消えたことを伝える", async () => {
    const app = await openReadyApp();
    keepComposerDraft({ runTarget: "mirage", sessionId: "1" }, "つづきは後で書く");
    act(() => app.current.lock());

    expect(composerDraftOf({ runTarget: "mirage", sessionId: "1" })).toBe("");
    expect(app.current.discardedByLock).toBe("changes");
  });

  it("エンジンが再起動しても、登録したブラウザのタブは、そのまま使い続けられる", async () => {
    localStorage.setItem(localStorageKeys.browserRegistration, "r".repeat(43));
    vi.stubGlobal("fetch", restartedEngine(() => Response.json({ csrfToken: "n".repeat(43), browserToken: "s".repeat(43) })));
    const app = await openReadyApp();

    await act(() => clearTransfers());

    expect(app.current.state).toBe("ready");
    expect(app.current.requestFailure).toBeNull();
  });

  it("登録が無効なら、入り直しを1回試して、セッションが終わったことを知らせる", async () => {
    localStorage.setItem(localStorageKeys.browserRegistration, "r".repeat(43));
    const engine = restartedEngine(() => Response.json({ code: "invalid_browser_registration", message: "request rejected" }, { status: 401 }));
    vi.stubGlobal("fetch", engine);
    const app = await openReadyApp();

    await act(() => clearTransfers().catch(() => undefined));

    expect(app.current.state).toBe("session-ended");
    expect(engine.mock.calls.filter(([path]) => path === "/api/v1/session/recover")).toHaveLength(1);
  });

  it("エンジンの失敗で入り直せないときは、その理由を伝える", async () => {
    localStorage.setItem(localStorageKeys.browserRegistration, "r".repeat(43));
    vi.stubGlobal("fetch", restartedEngine(() => Response.json({ code: "browser_registration_storage_full", message: "request rejected" }, { status: 507 })));
    const app = await openReadyApp();

    await act(() => clearTransfers().catch(() => undefined));

    expect(app.current.state).toBe("error");
    expect(app.current.failure).toBe("browser_registration_storage_full");
  });

  it("ロック中の失敗の知らせを、ロックを解除したあとまで残さない", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const sources = {
      bootstrap: () => Promise.resolve({ csrfToken }),
      health: () => Promise.resolve({ status: "ok" as const, version: "0.1.0" }),
      vault: () => Promise.resolve(vaultStatus({ unlocked: false })),
    };
    const { result } = renderHook(() => useAppSession(sources));
    await waitFor(() => expect(result.current.state).toBe("locked"));
    await act(() => apiClient.health().then(() => undefined, () => undefined));
    expect(result.current.requestFailure).not.toBeNull();

    act(() => result.current.openVault(vaultStatus()));

    expect(result.current.state).toBe("ready");
    expect(result.current.requestFailure).toBeNull();
  });
});
