import { apiClient } from "./client";
import { readOptions, type ReadScope } from "./readScope";
import { localApiBase } from "./remoteEngines";
import { issueActionExplainedLocally, postEmpty, postJSON, putJSON } from "./guards";
import type { components } from "./schema";
import { unattendedRequest } from "./unattendedRequest";
import { validateOpenAPISchema } from "./validators.generated";

export type SyncStatus = components["schemas"]["SyncStatus"];
export type SyncKeyResponse = components["schemas"]["SyncKeyResponse"];
export type SyncSetupCheckRequest = components["schemas"]["SyncSetupCheckRequest"];
export type SyncSetupCheckResponse = components["schemas"]["SyncSetupCheckResponse"];
export type SyncSetupRequest = components["schemas"]["SyncSetupRequest"];
export type SyncSetupResponse = components["schemas"]["SyncSetupResponse"];
export type SyncSetupExport = components["schemas"]["SyncSetupExport"];
export type SyncSetupImportRequest = components["schemas"]["SyncSetupImportRequest"];
export type SyncDirection = components["schemas"]["SyncDirection"];
export type SnapshotSummary = components["schemas"]["SnapshotSummary"];
export type SyncOperation = components["schemas"]["SyncOperation"];
export type PushResult = components["schemas"]["PushResult"];
export type PushResponse = components["schemas"]["PushResponse"];
export type SyncPushDraft = components["schemas"]["SyncPushDraft"];
export type SyncExclusions = components["schemas"]["SyncExclusions"];
export type PullResponse = components["schemas"]["PullResponse"];
export type SyncBucketStatus = components["schemas"]["SyncBucketStatus"];
export type SyncHistory = components["schemas"]["SyncHistory"];
export type SyncHistoryRevision = components["schemas"]["SyncHistoryRevision"];
export type SyncHistoryDiff = components["schemas"]["SyncHistoryDiff"];

const locallyExplainedSyncFailures = [
  "bucket_authentication_failed",
  "bucket_access_denied",
  "bucket_not_found",
  "bucket_rate_limited",
  "bucket_unavailable",
  "bucket_refused",
  "bucket_timeout",
  "bucket_dns_failed",
  "bucket_tls_failed",
  "bucket_unreachable",
  "snapshot_download_incomplete",
  "snapshot_cost_refused",
  "snapshot_schema_unsupported",
  "snapshot_rejected",
  "snapshot_too_large",
  "wrong_passphrase",
  "sync_ignore_invalid",
] as const;

// 画面は、定期に読み直すもの（次に送る変更とバケットの状態）を読めない理由を、それぞれの場所に出し続ける。定期の読み直しの
// たびに、閉じた共通の知らせを出し直さない。
const polledReadExplainedFailures = [
  ...unattendedRequest.locallyHandledCodes,
  ...locallyExplainedSyncFailures,
  "sync_internal_failed",
] as const;

const SYNC_FORCE_PUSH_ACTION_KIND = "sync.force_push";
const SYNC_FORCE_PUSH_TARGET = "remote-workspace";

// SnapshotPull は、pullSnapshot の要求である。省ける項目に `| undefined` を付けるのは、呼び出し側が持っている
// 値（まだ選んでいない resolve など）をそのまま渡せるようにするためである。
export type SnapshotPull = {
  apply: boolean;
  resolve?: "local" | "remote" | undefined;
  historyKey?: string | undefined;
  expected?: Pick<PullResponse, "remoteETag" | "remoteRevision"> | undefined;
  acceptRemoteHead?: boolean | undefined;
};

export type SyncApi = {
  syncStatus(): Promise<SyncStatus>;
  checkSyncSetup(
    settings: SyncSetupCheckRequest,
  ): Promise<SyncSetupCheckResponse>;
  completeSyncSetup(settings: SyncSetupRequest): Promise<SyncSetupResponse>;
  exportSyncSetup(): Promise<SyncSetupExport>;
  importSyncSetup(request: SyncSetupImportRequest): Promise<SyncSetupResponse>;
  syncExclusions(): Promise<SyncExclusions>;
  saveSyncExclusions(document: string): Promise<SyncExclusions>;
  syncPushDraft(): Promise<SyncPushDraft>;
  pushSnapshot(message: string): Promise<PushResponse>;
  forcePushSnapshot(message: string): Promise<PushResponse>;
  syncBucketStatus(): Promise<SyncBucketStatus>;
  syncHistory(): Promise<SyncHistory>;
  diffSyncHistory(key: string): Promise<SyncHistoryDiff>;
  pullSnapshot(pull: SnapshotPull): Promise<PullResponse>;
  setSyncKey(
    key?: string,
    confirmHistoryLoss?: boolean,
  ): Promise<SyncKeyResponse>;
  setAutoSync(enabled: boolean): Promise<SyncStatus>;
  // setSyncDirection は、保存してある同期先・認証情報・鍵のまま、このマシンの方向だけを変える。
  setSyncDirection(direction: SyncDirection): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;

};

function validateSyncStatus(value: unknown): SyncStatus {
  return validateOpenAPISchema<SyncStatus>("SyncStatus", value);
}

function validateSyncSetupCheck(value: unknown): SyncSetupCheckResponse {
  return validateOpenAPISchema<SyncSetupCheckResponse>("SyncSetupCheckResponse", value);
}

function validateSyncSetup(value: unknown): SyncSetupResponse {
  return validateOpenAPISchema<SyncSetupResponse>("SyncSetupResponse", value);
}

function validateSyncKey(value: unknown): SyncKeyResponse {
  return validateOpenAPISchema<SyncKeyResponse>("SyncKeyResponse", value);
}

function validatePushResponse(value: unknown): PushResponse {
  return validateOpenAPISchema<PushResponse>("PushResponse", value);
}

function validateSyncPushDraft(value: unknown): SyncPushDraft {
  return validateOpenAPISchema<SyncPushDraft>("SyncPushDraft", value);
}

function validateSyncSetupExport(value: unknown): SyncSetupExport {
  return validateOpenAPISchema<SyncSetupExport>("SyncSetupExport", value);
}

function validateSyncExclusions(value: unknown): SyncExclusions {
  return validateOpenAPISchema<SyncExclusions>("SyncExclusions", value);
}

function validateSyncBucketStatus(value: unknown): SyncBucketStatus {
  return validateOpenAPISchema<SyncBucketStatus>("SyncBucketStatus", value);
}

function validateSyncHistory(value: unknown): SyncHistory {
  return validateOpenAPISchema<SyncHistory>("SyncHistory", value);
}

function validateSyncHistoryDiff(value: unknown): SyncHistoryDiff {
  return validateOpenAPISchema<SyncHistoryDiff>("SyncHistoryDiff", value);
}

function validatePullResponse(value: unknown): PullResponse {
  return validateOpenAPISchema<PullResponse>("PullResponse", value);
}

// Remote synchronization of the workspace through an object store: setup,
// status, push and pull, the history, and the shared key.
// createSyncApi は、base（engineApiBase）のエンジンの同期の API である。リモートセッションを選んでいる間は、
// その実行先の同期を、このマシンのエンジンの取り次ぎで操作する。
export function createSyncApi(base: string, reads?: ReadScope): SyncApi {
  return {
    async syncStatus() {
      return validateSyncStatus(await apiClient.read(`${base}/sync`, readOptions(reads)));
    },
    async checkSyncSetup(settings) {
      return validateSyncSetupCheck(
        await postJSON<unknown>(`${base}/sync/setup/check`, settings, { locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
    async completeSyncSetup(settings) {
      return validateSyncSetup(
        await putJSON<unknown>(`${base}/sync/setup`, settings, locallyExplainedSyncFailures),
      );
    },
    async exportSyncSetup() {
      return validateSyncSetupExport(
        await postJSON<unknown>(`${base}/sync/setup/export`, undefined, { locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
    async importSyncSetup(request) {
      return validateSyncSetup(
        await postJSON<unknown>(`${base}/sync/setup/import`, request, { locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
    async syncExclusions() {
      return validateSyncExclusions(
        await apiClient.read(`${base}/sync/exclusions`, readOptions(reads)),
      );
    },
    async saveSyncExclusions(document) {
      return validateSyncExclusions(
        await putJSON<unknown>(`${base}/sync/exclusions`, { document }, ["sync_ignore_invalid"]),
      );
    },
    async syncPushDraft() {
      return validateSyncPushDraft(
        await apiClient.read(`${base}/sync/push`, { ...readOptions(reads), locallyHandledCodes: polledReadExplainedFailures }),
      );
    },
    async pushSnapshot(message) {
      return validatePushResponse(
        await postJSON<unknown>(`${base}/sync/push`, { message }, { locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
    async forcePushSnapshot(message) {
      // 確認のトークンを作るときも、エンジンはバケットの今の世代を読む。
      const token = await issueActionExplainedLocally({
        kind: SYNC_FORCE_PUSH_ACTION_KIND,
        target: SYNC_FORCE_PUSH_TARGET,
        base,
        locallyHandledCodes: locallyExplainedSyncFailures,
      });
      return validatePushResponse(
        await postJSON<unknown>(`${base}/sync/force-push`, { message }, {
          actionToken: token,
          locallyHandledCodes: locallyExplainedSyncFailures,
        }),
      );
    },
    async syncBucketStatus() {
      return validateSyncBucketStatus(
        await apiClient.read(`${base}/sync/bucket`, { ...readOptions(reads), locallyHandledCodes: polledReadExplainedFailures }),
      );
    },
    async syncHistory() {
      return validateSyncHistory(
        await apiClient.read(`${base}/sync/history`, { ...readOptions(reads), locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
    async diffSyncHistory(key) {
      return validateSyncHistoryDiff(
        await postJSON<unknown>(`${base}/sync/history/diff`, { key }, { locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
    async pullSnapshot({ apply, resolve, historyKey, expected, acceptRemoteHead }) {
      if (apply && expected === undefined) throw new Error("invalid_request");
      const request = {
        apply,
        ...(resolve === undefined ? {} : { resolve }),
        ...(historyKey === undefined ? {} : { historyKey }),
        ...(acceptRemoteHead === undefined ? {} : { acceptRemoteHead }),
        ...(expected === undefined
          ? {}
          : {
              expectedETag: expected.remoteETag,
              expectedRevision: expected.remoteRevision,
            }),
      };
      return validatePullResponse(
        await postJSON<unknown>(`${base}/sync/pull`, request, {
          locallyHandledCodes: [
            ...locallyExplainedSyncFailures,
            "sync_local_changed",
            "sync_workspace_busy",
            "sync_pending_transaction",
          ],
        }),
      );
    },
    async setSyncKey(key, confirmHistoryLoss) {
      return validateSyncKey(
        await putJSON<unknown>(`${base}/sync/key`, {
          ...(key === undefined ? {} : { key }),
          ...(confirmHistoryLoss === undefined ? {} : { confirmHistoryLoss }),
        }, locallyExplainedSyncFailures),
      );
    },
    async setAutoSync(enabled) {
      return validateSyncStatus(
        await putJSON<unknown>(`${base}/sync/auto`, { enabled }),
      );
    },
    async setSyncDirection(direction) {
      return validateSyncStatus(
        await putJSON<unknown>(`${base}/sync/direction`, { direction }),
      );
    },
    async syncNow() {
      return validateSyncStatus(
        await postEmpty<unknown>(`${base}/sync/now`, { locallyHandledCodes: locallyExplainedSyncFailures }),
      );
    },
  };
}

export const syncApi = createSyncApi(localApiBase);
