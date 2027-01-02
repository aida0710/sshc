import { apiClient } from "./client";
import { patchJSON, postJSON } from "./guards";
import { readOptions, type ReadScope } from "./readScope";
import { localApiBase } from "./remoteEngines";
import { storageFailureCodes } from "./storageFailures";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

export type Overview = components["schemas"]["Overview"];
export type HostEntry = components["schemas"]["HostEntry"];
export type HostIdentity = components["schemas"]["HostIdentity"];
export type HostDetail = components["schemas"]["HostDetail"];
export type FormField = components["schemas"]["FormField"];
export type FieldEdit = components["schemas"]["FieldEdit"];
export type EditRequest = components["schemas"]["EditRequest"];
export type SavePreview = components["schemas"]["SavePreview"];
export type EffectiveChange = components["schemas"]["EffectiveChange"];
export type SaveResult = components["schemas"]["SaveResult"];
export type UndoChangeResult = components["schemas"]["UndoChangeResult"];
export type FileContents = components["schemas"]["FileContents"];
export type FileNode = components["schemas"]["FileNode"];
export type FileDiff = components["schemas"]["FileDiff"];
export type DiffLine = components["schemas"]["DiffLine"];
export type ConflictReport = components["schemas"]["ConflictReport"];
export type HistoryEntry = components["schemas"]["HistoryEntry"];
export type PendingTransaction = components["schemas"]["PendingTransaction"];
export type PendingChanges = components["schemas"]["PendingChanges"];
export type PendingFileChange = components["schemas"]["PendingFileChange"];
export type PendingRecovery = components["schemas"]["PendingRecovery"];
export type PendingFileState = components["schemas"]["PendingFileState"];
export type Metadata = components["schemas"]["Metadata"];
export type GroupMetadata = components["schemas"]["GroupMetadata"];
export type GroupView = components["schemas"]["GroupView"];
export type HostMetadata = components["schemas"]["HostMetadata"];
export type Notice = components["schemas"]["Notice"];
export type Diagnostic = components["schemas"]["Diagnostic"];
export type CreateConnectionRequest = components["schemas"]["CreateConnectionRequest"];
export type CreateConnectionAuthentication = components["schemas"]["CreateConnectionAuthentication"];
export type CreateConnectionResponse = components["schemas"]["CreateConnectionResponse"];
export type UpdateConnectionRequest = components["schemas"]["UpdateConnectionRequest"];
// AuthenticationRouteChanges は、保存すると行き先が変わる接続先と、その行き先に結び付けてある割り当ての一覧である。
export type AuthenticationRouteChanges = components["schemas"]["AuthenticationRouteChanges"];
export type AuthenticationRouteChange = components["schemas"]["AuthenticationRouteChange"];
export type AuthenticationRouteConfirmation = components["schemas"]["AuthenticationRouteConfirmation"];
export type UpdateConnectionPassword = components["schemas"]["UpdateConnectionPassword"];
export type UpdateConnectionKeyPassphrase = components["schemas"]["UpdateConnectionKeyPassphrase"];
export type UpdateConnectionTOTP = components["schemas"]["UpdateConnectionTOTP"];

// hostMetadataEditRequest は、接続 1 件の metadata だけを変える保存要求を作る。base は
// 画面が読み込んだときのその接続の metadata（無ければ識別子だけ）で、サーバーはいまの
// ディスクと違えば metadata_changed で断る。next が null ならその entry を消し、識別子が
// base と違えば別の接続へ付け直す。
export function hostMetadataEditRequest(base: HostMetadata, next: HostMetadata | null): EditRequest {
  return {
    kind: "metadata",
    path: base.identity.path,
    alias: base.identity.alias,
    hostMetadataBase: base,
    ...(next === null ? {} : { hostMetadata: next }),
  };
}




function validateOverview(value: unknown): Overview {
  return validateOpenAPISchema<Overview>("Overview", value);
}

function validateHostDetail(value: unknown): HostDetail {
  return validateOpenAPISchema<HostDetail>("HostDetail", value);
}

function validateFileContents(value: unknown): FileContents {
  return validateOpenAPISchema<FileContents>("FileContents", value);
}

function validateUnincludedFiles(value: unknown): string[] {
  return validateOpenAPISchema<components["schemas"]["UnincludedConfigFiles"]>("UnincludedConfigFiles", value).paths;
}

function validateSavePreview(value: unknown): SavePreview {
  return validateOpenAPISchema<SavePreview>("SavePreview", value);
}

function validateSaveResult(value: unknown): SaveResult {
  return validateOpenAPISchema<SaveResult>("SaveResult", value);
}

function validateUndoChangeResult(value: unknown): UndoChangeResult {
  return validateOpenAPISchema<UndoChangeResult>("UndoChangeResult", value);
}

function validateCreateConnectionResponse(value: unknown): CreateConnectionResponse {
  return validateOpenAPISchema<CreateConnectionResponse>("CreateConnectionResponse", value);
}

function validatePendingRecovery(value: unknown): PendingRecovery {
  return validateOpenAPISchema<PendingRecovery>("PendingRecovery", value);
}

function validatePendingChanges(value: unknown): PendingChanges {
  return validateOpenAPISchema<PendingChanges>("PendingChanges", value);
}

function validateHistory(value: unknown): HistoryEntry[] {
  return validateOpenAPISchema<components["schemas"]["HistoryList"]>("HistoryList", value).entries;
}

// createConfigApi is the SSH configuration API of the engine at base (engineApiBase). The reads of a run target end
// with `reads` when the screen leaves it.
export function createConfigApi(base: string, reads?: ReadScope) {
  return {
    async overview(): Promise<Overview> {
      return validateOverview(await apiClient.read(`${base}/config/overview`, readOptions(reads)));
    },
    async host(path: string, alias: string): Promise<HostDetail> {
      const query = new URLSearchParams({ path, alias });
      return validateHostDetail(await apiClient.read(`${base}/config/host?${query.toString()}`));
    },
    async file(path: string): Promise<FileContents> {
      const query = new URLSearchParams({ path });
      return validateFileContents(await apiClient.read(`${base}/config/file?${query.toString()}`));
    },
    // unincludedFiles は、どの Include からも読まれない設定ファイルのパスを読む。この操作より古い sshc エンジンは404を返す。
    async unincludedFiles(): Promise<string[]> {
      return validateUnincludedFiles(await apiClient.read(`${base}/config/unincluded-files`, readOptions(reads)));
    },
    async preview(request: EditRequest): Promise<SavePreview> {
      return validateSavePreview(await postJSON<unknown>(`${base}/config/preview`, request));
    },
    async save(request: EditRequest): Promise<SaveResult> {
      return validateSaveResult(await postJSON<unknown>(`${base}/config/save`, request));
    },
    // createFile は、新しいファイルを作る。もう何かあるパスなら、sshc エンジンが destination_exists で断る。
    async createFile(path: string, contents: string): Promise<SaveResult> {
      const request: EditRequest = { kind: "file_raw", path, base: "", raw: contents };
      return validateSaveResult(await postJSON<unknown>(`${base}/config/save?newFile=true`, request));
    },
    async createConnection(request: CreateConnectionRequest): Promise<CreateConnectionResponse> {
      return validateCreateConnectionResponse(await postJSON<unknown>(`${base}/connections`, request));
    },
    async updateConnection(request: UpdateConnectionRequest): Promise<SaveResult> {
      return validateSaveResult(await patchJSON<unknown>(`${base}/connections`, request));
    },
    async renameGroup(from: string, to: string, authenticationRoutes?: AuthenticationRouteConfirmation): Promise<SaveResult> {
      return validateSaveResult(await postJSON<unknown>(`${base}/config/groups/rename`,
        { from, to, ...(authenticationRoutes === undefined ? {} : { authenticationRoutes }) }));
    },
    async deleteGroup(name: string, destination: string, authenticationRoutes?: AuthenticationRouteConfirmation): Promise<SaveResult> {
      return validateSaveResult(await postJSON<unknown>(`${base}/config/groups/delete`,
        { name, destination, ...(authenticationRoutes === undefined ? {} : { authenticationRoutes }) }));
    },
    async history(): Promise<HistoryEntry[]> {
      return validateHistory(await apiClient.read(`${base}/history`, readOptions(reads)));
    },
    async restore(transactionId: string, path: string, authenticationRoutes?: AuthenticationRouteConfirmation): Promise<SaveResult> {
      return validateSaveResult(await postJSON<unknown>(`${base}/history/restore`,
        { transactionId, path, ...(authenticationRoutes === undefined ? {} : { authenticationRoutes }) }));
    },
    // undoChange は、削除（接続先・設定のファイル・グループ）をまるごと取り消す。削除のあとでそのファイルが
    // 変わっていれば changed_after_deletion、取り消せない変更なら undo_unavailable で断られる。
    async undoChange(transactionId: string): Promise<UndoChangeResult> {
      return validateUndoChangeResult(await postJSON<unknown>(`${base}/history/undo`, { transactionId }));
    },
    async pendingChanges(transactionId: string): Promise<PendingChanges> {
      return validatePendingChanges(await apiClient.read(`${base}/history/pending/${encodeURIComponent(transactionId)}`, readOptions(reads)));
    },
    // pendingRecovery は、中断した変更をどう片付けられるかと、ファイルごとの現在の状態を読む。この操作より古い sshc
    // エンジンは、パスを ID の形の誤りと読んで400を返す。ほかの sshc が書き込み中なら workspace_busy で断る。読めなくても
    // 画面は前からの操作を出すので、共通の通知には出さない。
    async pendingRecovery(transactionId: string): Promise<PendingRecovery> {
      return validatePendingRecovery(await apiClient.read(`${base}/history/pending/${encodeURIComponent(transactionId)}/recovery`,
        { ...readOptions(reads), locallyHandledCodes: ["workspace_busy"] }));
    },
    // discardPending は、中断した変更の記録を破棄する。断られた理由は、確認のダイアログが出す。消せたかを確かめられなかった
    // 一時ファイルは、破棄の履歴に並ぶ（leftoverTemporaryFiles）。
    async discardPending(transactionId: string): Promise<void> {
      await postJSON<unknown>(`${base}/history/discard`, { transactionId }, {
        locallyHandledCodes: ["workspace_busy", "internal_error", ...storageFailureCodes("recovery")],
      });
    },
    async recover(transactionId: string, action: "complete" | "rollback"): Promise<void> {
      await postJSON<unknown>(`${base}/history/recover`, { transactionId, action }, { locallyHandledCodes: storageFailureCodes("recovery") });
    },
  };
}

export type ConfigApi = ReturnType<typeof createConfigApi>;

export const configApi: ConfigApi = createConfigApi(localApiBase);

