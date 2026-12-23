import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { withStorageReason } from "../ui/storageFailureMessage";

const refusalKeys: Partial<Record<string, MessageKey>> = {
  wrong_passphrase: "lock.wrong",
  workspace_busy: "lock.storageBusy",
  workspace_pending_transaction: "lock.pendingTransaction",
  vault_backups_too_many: "lock.tooManyBackups",
};

// vaultFailureMessage は、ロック画面の操作（作成、ロックの解除、復元、作り直し）に共通の、断られた理由の文である。
// どの操作でも同じ理由は同じ文で説明する。理由が分からなければ、何が失敗したか（failure）だけを返す。
export function vaultFailureMessage(t: Translate, failure: string, code: string): string {
  const refusal = refusalKeys[code];
  return refusal === undefined ? withStorageReason(t, failure, code) : t(refusal);
}
