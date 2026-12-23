import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient, whenRequestFailed } from "./client";
import { remoteEnginesApi } from "./remoteEngines";
import { createSyncApi } from "./sync";
import { terminalSessionsApi } from "./terminalSessions";
import { terminalWorkspacesApi } from "./terminalWorkspaces";
import { createVaultApi } from "./vault";
import { createVPNApi } from "./vpn";
import { createSnippetsApi } from "../snippets/api";

const base = "/api/v1";

beforeEach(() => {
  apiClient.setCSRF("c".repeat(43));
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
});

afterEach(() => {
  apiClient.clear();
  whenRequestFailed(null);
  vi.unstubAllGlobals();
});

it.each([
  ["切れたターミナルのつなぎ直し", () => terminalSessionsApi.terminalStreamTicket("3f9c")],
  ["セッションの一覧の読み直し", () => terminalSessionsApi.terminalSessions()],
  ["workspaceの一覧の読み直し", () => terminalWorkspacesApi.list()],
  ["Vaultがロックされていないかの確かめ直し", () => createVaultApi(base).passwordVault()],
  ["リモートセッションの操作の経過の読み足し", () => remoteEnginesApi.actionLog("mirage", 0)],
  ["同期の保存先の状態の読み直し", () => createSyncApi(base).syncBucketStatus()],
  ["VPNのルートの状態の読み直し", () => createVPNApi(base).vpnOverview()],
  ["スニペットの実行の経過の読み直し", () => createSnippetsApi(base).job("job-1")],
])("%sがエンジンに届かなくても、共通の失敗の知らせを出さない", async (_name, request) => {
  const reported = vi.fn();
  whenRequestFailed(reported);

  await expect(request()).rejects.toThrow("fetch failed");

  expect(reported).not.toHaveBeenCalled();
});

it("ユーザーが押した操作がエンジンに届かなければ、共通の失敗の知らせを出す", async () => {
  const reported = vi.fn();
  whenRequestFailed(reported);

  await expect(terminalSessionsApi.reconnectTerminalSession("3f9c")).rejects.toThrow("fetch failed");

  expect(reported).toHaveBeenCalledWith(expect.objectContaining({ code: "network_request_failed", path: "/api/v1/terminal/sessions/3f9c/reconnect" }));
});
