import { apiClient } from "./client";
import { postJSON, putJSON } from "./guards";
import { learnRunTargetNames } from "./runTargetNames";
import type { components } from "./schema";
import { unattendedRequest } from "./unattendedRequest";
import { validateOpenAPISchema } from "./validators.generated";

export type RemoteEngine = components["schemas"]["RemoteEngine"];
export type RemoteEngineList = components["schemas"]["RemoteEngineList"];
export type RemoteEngineStatus = components["schemas"]["RemoteEngineStatus"];
export type RemoteEngineAction = components["schemas"]["RemoteEngineAction"];
export type RemoteEngineActionStarted = components["schemas"]["RemoteEngineActionStarted"];
export type RemoteEngineActionLog = components["schemas"]["RemoteEngineActionLog"];

// 足したリモートセッションは、接続名ではなく ID（RemoteEngine の id）で指す（runTargetNames.ts）。
export type RemoteEnginesApi = {
  list(): Promise<RemoteEngineList>;
  // add は、接続名 alias の接続先を足す。
  add(alias: string): Promise<RemoteEngine>;
  remove(runTarget: string): Promise<RemoteEngineList>;
  status(runTarget: string): Promise<RemoteEngineStatus>;
  // control starts the action on the host; actionLog reads its progress and
  // what the host's sshc wrote from cursor on.
  control(runTarget: string, action: RemoteEngineAction): Promise<RemoteEngineActionStarted>;
  actionLog(runTarget: string, cursor: number): Promise<RemoteEngineActionLog>;
  unlockVault(runTarget: string, passphrase: string): Promise<void>;
};

const enginePath = (runTarget: string) => `/api/v1/engines/${encodeURIComponent(runTarget)}`;

function remoteEngineList(answer: unknown): RemoteEngineList {
  const list = validateOpenAPISchema<RemoteEngineList>("RemoteEngineList", answer);
  learnRunTargetNames(list.engines);
  return list;
}

// The engines on SSH hosts added as run targets. This machine's engine
// forwards their terminal API (see engineTerminalBase).
export const remoteEnginesApi: RemoteEnginesApi = {
  async list() {
    return remoteEngineList(await apiClient.read("/api/v1/engines", unattendedRequest));
  },
  async add(alias) {
    const added = validateOpenAPISchema<RemoteEngine>("RemoteEngine", await postJSON<unknown>("/api/v1/engines", { alias }));
    learnRunTargetNames([added]);
    return added;
  },
  async remove(runTarget) {
    return remoteEngineList(await apiClient.mutate<unknown>(enginePath(runTarget), { method: "DELETE" }));
  },
  async status(runTarget) {
    return validateOpenAPISchema<RemoteEngineStatus>("RemoteEngineStatus", await apiClient.read(`${enginePath(runTarget)}/status`));
  },
  async control(runTarget, action) {
    return validateOpenAPISchema<RemoteEngineActionStarted>("RemoteEngineActionStarted", await postJSON<unknown>(`${enginePath(runTarget)}/control`, { action }));
  },
  async actionLog(runTarget, cursor) {
    return validateOpenAPISchema<RemoteEngineActionLog>("RemoteEngineActionLog", await apiClient.read(`${enginePath(runTarget)}/control/log?cursor=${cursor}`, unattendedRequest));
  },
  async unlockVault(runTarget, passphrase) {
    await postJSON<void>(`${enginePath(runTarget)}/vault/unlock`, { passphrase });
  },
};

// chooseRemoteEngineScreenPreset は、runTarget のリモートセッションで、このマシンの画面が読むこのマシンのプリセットを選び、
// 選んだものの入った一覧を返す。選んだものはこのマシンに残り、接続先には送らない。
export async function chooseRemoteEngineScreenPreset(runTarget: string, presetId: string): Promise<RemoteEngineList> {
  return remoteEngineList(await putJSON<unknown>(`${enginePath(runTarget)}/screen-preset`, { presetId }));
}

// localApiBase is the API of this machine's engine. engineApiBase is the API of the engine a screen works with:
// this machine's (runTarget null), or a run target's as this machine's engine forwards it. Only the routes this
// machine's engine names are forwarded (registerRemoteEngineRoutes); what stays this machine's is never read with it.
export const localApiBase = "/api/v1";
export function engineApiBase(runTarget: string | null): string {
  return runTarget === null ? localApiBase : enginePath(runTarget);
}

// runTargetOfPath は、path の要求が相手にした sshcエンジンである。リモートセッションへ取り次ぐ要求ならその ID、ほかは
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
export function engineTerminalBase(runTarget: string): string {
  return `${enginePath(runTarget)}/terminal`;
}

export function engineStreamPath(runTarget: string): string {
  return `/engines/${encodeURIComponent(runTarget)}/terminal/stream`;
}
