import { apiClient } from "./client";
import { postJSON, putJSON } from "./guards";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

export type RemoteEngineList = components["schemas"]["RemoteEngineList"];
export type RemoteSessionIndicator = components["schemas"]["RemoteSessionIndicator"];
export type RemoteEngineStatus = components["schemas"]["RemoteEngineStatus"];
export type RemoteEngineAction = components["schemas"]["RemoteEngineAction"];
export type RemoteEngineActionStarted = components["schemas"]["RemoteEngineActionStarted"];
export type RemoteEngineActionLog = components["schemas"]["RemoteEngineActionLog"];

export type RemoteEnginesApi = {
  list(): Promise<RemoteEngineList>;
  add(alias: string): Promise<void>;
  remove(alias: string): Promise<RemoteEngineList>;
  status(alias: string): Promise<RemoteEngineStatus>;
  // control starts the action on the host; actionLog reads its progress and
  // what the host's sshc wrote from cursor on.
  control(alias: string, action: RemoteEngineAction): Promise<RemoteEngineActionStarted>;
  actionLog(alias: string, cursor: number): Promise<RemoteEngineActionLog>;
  unlockVault(alias: string, passphrase: string): Promise<void>;
};

const enginePath = (alias: string) => `/api/v1/engines/${encodeURIComponent(alias)}`;

// 一覧は起動時と未読の印の定期取得が裏で読む。このマシンのエンジンに届かないだけなら次の取得で読み直せ、
// エンジンが止まったときは画面がそれを示すので、共通の通知は出さない。
const quietListFailures = ["network_request_failed"] as const;

// The engines on SSH hosts added as run targets. This machine's engine
// forwards their terminal API (see engineTerminalBase).
export const remoteEnginesApi: RemoteEnginesApi = {
  async list() {
    return validateOpenAPISchema<RemoteEngineList>("RemoteEngineList", await apiClient.read("/api/v1/engines", { locallyHandledCodes: quietListFailures }));
  },
  async add(alias) {
    validateOpenAPISchema("RemoteEngine", await postJSON<unknown>("/api/v1/engines", { alias }));
  },
  async remove(alias) {
    return validateOpenAPISchema<RemoteEngineList>("RemoteEngineList", await apiClient.mutate<unknown>(enginePath(alias), { method: "DELETE" }));
  },
  async status(alias) {
    return validateOpenAPISchema<RemoteEngineStatus>("RemoteEngineStatus", await apiClient.read(`${enginePath(alias)}/status`));
  },
  async control(alias, action) {
    return validateOpenAPISchema<RemoteEngineActionStarted>("RemoteEngineActionStarted", await postJSON<unknown>(`${enginePath(alias)}/control`, { action }));
  },
  async actionLog(alias, cursor) {
    return validateOpenAPISchema<RemoteEngineActionLog>("RemoteEngineActionLog", await apiClient.read(`${enginePath(alias)}/control/log?cursor=${cursor}`));
  },
  async unlockVault(alias, passphrase) {
    await postJSON<void>(`${enginePath(alias)}/vault/unlock`, { passphrase });
  },
};

// chooseRemoteEngineScreenPreset は、alias のリモートセッションで、このマシンの画面が読むこのマシンのプリセットを選び、
// 選んだものの入った一覧を返す。選んだものはこのマシンに残り、接続先には送らない。
export async function chooseRemoteEngineScreenPreset(alias: string, presetId: string): Promise<RemoteEngineList> {
  return validateOpenAPISchema<RemoteEngineList>("RemoteEngineList", await putJSON<unknown>(`${enginePath(alias)}/screen-preset`, { presetId }));
}

// chooseRemoteSessionIndicator は、リモートセッションを選んでいる間にこのマシンの画面へ出すものを選び、選んだものの
// 入った一覧を返す。選んだものはこのマシンに残り、接続先には送らない。
export async function chooseRemoteSessionIndicator(indicator: RemoteSessionIndicator): Promise<RemoteEngineList> {
  return validateOpenAPISchema<RemoteEngineList>("RemoteEngineList", await putJSON<unknown>("/api/v1/remote-session-indicator", { indicator }));
}

// chooseConversationBackground は、このマシンの画面が Claude Code のチャットにターミナルの背景の画像を出すかを選び、
// 選んだものの入った一覧を返す。選んだものはこのマシンに残り、接続先には送らない。
export async function chooseConversationBackground(shown: boolean): Promise<RemoteEngineList> {
  return validateOpenAPISchema<RemoteEngineList>("RemoteEngineList", await putJSON<unknown>("/api/v1/conversation-background", { shown }));
}

// localApiBase is the API of this machine's engine. engineApiBase is the API of the engine a screen works with:
// this machine's (runTarget null), or a run target's as this machine's engine forwards it. Only the routes this
// machine's engine names are forwarded (registerRemoteEngineRoutes); what stays this machine's is never read with it.
export const localApiBase = "/api/v1";
export function engineApiBase(runTarget: string | null): string {
  return runTarget === null ? localApiBase : enginePath(runTarget);
}

// runTargetOfPath は、path の要求が相手にした sshcエンジンである。リモートセッションへ取り次ぐ要求なら接続名、ほかは
// null（クライアントのエンジン）。失敗した要求が、どのマシンの話かを言うのに使う。
export function runTargetOfPath(path: string): string | null {
  const forwarded = /^\/api\/v1\/engines\/([^/]+)\//u.exec(path);
  if (forwarded === null) return null;
  try {
    return decodeURIComponent(forwarded[1]!);
  } catch {
    return null;
  }
}

// engineTerminalBase is the terminal API of a run-target engine, as this
// machine's engine forwards it; engineStreamPath is its terminal stream.
export function engineTerminalBase(alias: string): string {
  return `${enginePath(alias)}/terminal`;
}

export function engineStreamPath(alias: string): string {
  return `/engines/${encodeURIComponent(alias)}/terminal/stream`;
}
