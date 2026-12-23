import { storageFailureReason, type StorageFailureReason } from "../api/storageFailures";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";

const reasonKeys: Record<StorageFailureReason, MessageKey> = {
  storage_permission_denied: "storageFailure.permissionDenied",
  storage_full: "storageFailure.full",
  storage_read_only: "storageFailure.readOnly",
  storage_io_failed: "storageFailure.io",
};

// withStorageReason は、何が失敗したか（failure）に、保存する場所に問題があったならその理由を続ける。ほかの理由で
// 失敗したなら failure のまま返す。
export function withStorageReason(t: Translate, failure: string, code: string): string {
  const reason = storageFailureReason(code);
  return reason === null ? failure : t("storageFailure.withReason", { failure, reason: t(reasonKeys[reason]) });
}
