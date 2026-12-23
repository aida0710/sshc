import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient, whenRequestFailed, whenSessionEnded } from "../api/client";
import { composerDraftOf, keepComposerDraft } from "../terminal/composerDrafts";
import { localStorageKeys, sessionStorageKeys } from "../ui/browserStorageKeys";
import { signOut } from "./signOut";

const token = "a".repeat(43);

beforeEach(() => {
  localStorage.setItem(localStorageKeys.browserRegistration, token);
  sessionStorage.setItem(sessionStorageKeys.sessionCSRF, token);
  apiClient.setCSRF(token);
});

afterEach(() => {
  whenSessionEnded(null);
  whenRequestFailed(null);
  apiClient.clear();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function keptTokens() {
  return [localStorage.getItem(localStorageKeys.browserRegistration), sessionStorage.getItem(sessionStorageKeys.sessionCSRF)];
}

it("エンジンが登録を消せなくても、ブラウザは登録とセッションのトークンを捨て、理由を添えてセッションの終わりへ移る", async () => {
  const ended = vi.fn();
  whenSessionEnded(ended);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
    Response.json({ code: "browser_registration_storage_full", message: "request rejected" }, { status: 507 }),
  ));

  await expect(signOut()).rejects.toThrow("browser_registration_storage_full");

  expect(keptTokens()).toEqual([null, null]);
  expect(ended).toHaveBeenCalledWith({ keptRegistration: "browser_registration_storage_full" });
});

it("エンジンに届かなければ、もう一度サインアウトできるようにトークンを残す", async () => {
  const ended = vi.fn();
  whenSessionEnded(ended);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));

  await expect(signOut()).rejects.toThrow("offline");

  expect(keptTokens()).toEqual([token, token]);
  expect(ended).not.toHaveBeenCalled();
});

it("サインアウトすると、チャットの書きかけの文を消す", async () => {
  const halfWritten = { runTarget: null, sessionId: "s1" };
  keepComposerDraft(halfWritten, "テストを足して");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

  await signOut();

  expect(composerDraftOf(halfWritten)).toBe("");
});
