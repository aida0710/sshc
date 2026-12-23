import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { reenterSession } from "./sessionReentry";

const registered = "r".repeat(43);
const replaced = "s".repeat(43);
const csrfToken = "n".repeat(43);
const reload = vi.fn();

function answer(body: unknown, status: number) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

const runningVersion = (version: string) => () => Promise.resolve({ status: "ok" as const, version });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem(localStorageKeys.browserRegistration, registered);
  reload.mockReset();
  vi.stubGlobal("location", { ...window.location, reload });
});

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  apiClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("登録で入り直すと、新しいトークンを保存して、そのままページを使い続ける", async () => {
  vi.stubGlobal("fetch", vi.fn(() => answer({ csrfToken, browserToken: replaced }, 200)));

  await expect(reenterSession({ openedVersion: "1.2.3", health: runningVersion("1.2.3") })).resolves.toEqual({ csrfToken });

  expect(localStorage.getItem(localStorageKeys.browserRegistration)).toBe(replaced);
  expect(reload).not.toHaveBeenCalled();
});

it("入り直して受け取った登録は、ページを閉じるときに、保存し終えたとエンジンに伝える", async () => {
  const fetcher = vi.fn((_path: string, _init?: RequestInit) => answer({ csrfToken, browserToken: replaced }, 200));
  vi.stubGlobal("fetch", fetcher);
  apiClient.setCSRF(csrfToken);
  await reenterSession({ openedVersion: "1.2.3", health: runningVersion("1.2.3") });
  fetcher.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));

  window.dispatchEvent(new Event("pagehide"));

  const [path, init] = fetcher.mock.lastCall!;
  expect(path).toBe("/api/v1/session/confirm-registration");
  expect(new Headers(init?.headers).get("X-SSHC-Browser")).toBe(replaced);
});

it("エンジンが別のバージョンに替わっていれば、ページを読み込み直す", async () => {
  vi.stubGlobal("fetch", vi.fn(() => answer({ csrfToken, browserToken: replaced }, 200)));

  await reenterSession({ openedVersion: "1.2.3", health: runningVersion("1.3.0") });

  expect(reload).toHaveBeenCalledTimes(1);
});

it("登録が断られたら、セッションの終わりを返す", async () => {
  vi.stubGlobal("fetch", vi.fn(() => answer({ code: "invalid_browser_registration", message: "request rejected" }, 401)));

  await expect(reenterSession({ openedVersion: "1.2.3", health: runningVersion("1.2.3") })).resolves.toEqual({ ending: {} });
});

it("エンジンの失敗で入り直せないときは、その理由を返し、登録を残す", async () => {
  vi.stubGlobal("fetch", vi.fn(() => answer({ code: "browser_registration_storage_full", message: "request rejected" }, 507)));

  await expect(reenterSession({ openedVersion: "1.2.3", health: runningVersion("1.2.3") }))
    .resolves.toEqual({ ending: { reentryFailure: "browser_registration_storage_full" } });
  expect(localStorage.getItem(localStorageKeys.browserRegistration)).toBe(registered);
});

it("エンジンに届かないときは、セッションを終わらせずに失敗を投げる", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));

  await expect(reenterSession({ openedVersion: "1.2.3", health: runningVersion("1.2.3") })).rejects.toThrow("Failed to fetch");
  expect(localStorage.getItem(localStorageKeys.browserRegistration)).toBe(registered);
});
