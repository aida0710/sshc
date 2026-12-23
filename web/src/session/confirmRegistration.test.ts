import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { confirmRegistrationOnceSaved } from "./confirmRegistration";

const received = "r".repeat(43);
const fetcher = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  fetcher.mockReset().mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal("fetch", fetcher);
  apiClient.setCSRF("c".repeat(43));
  localStorage.setItem(localStorageKeys.browserRegistration, received);
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  apiClient.clear();
  localStorage.clear();
});

function confirmedTokens(): (string | null)[] {
  return fetcher.mock.calls.map(([, init]) => new Headers((init as RequestInit).headers).get("X-SSHC-Browser"));
}

it("受け取ってすぐには伝えず、ブラウザがディスクに書いたころに一度だけ伝える", () => {
  confirmRegistrationOnceSaved(received);
  vi.advanceTimersByTime(10_000);
  expect(confirmedTokens()).toEqual([]);

  vi.advanceTimersByTime(120_000);
  window.dispatchEvent(new Event("pagehide"));
  expect(confirmedTokens()).toEqual([received]);
});

it("ページを閉じるときは、待たずに伝える", () => {
  confirmRegistrationOnceSaved(received);

  window.dispatchEvent(new Event("pagehide"));
  vi.advanceTimersByTime(120_000);

  expect(confirmedTokens()).toEqual([received]);
  expect(fetcher).toHaveBeenCalledWith("/api/v1/session/confirm-registration", expect.objectContaining({ keepalive: true }));
});

it("ほかのタブがトークンを替えていれば伝えない", () => {
  confirmRegistrationOnceSaved(received);
  localStorage.setItem(localStorageKeys.browserRegistration, "s".repeat(43));

  vi.advanceTimersByTime(120_000);

  expect(confirmedTokens()).toEqual([]);
});
