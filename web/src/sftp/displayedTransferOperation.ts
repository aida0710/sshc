import type { MessageKey } from "../i18n/messages";
import type { TransferJob } from "./api";

// DisplayedTransferOperation は、画面が言い分ける転送の種類である。ローカルとの転送（get・put）は、ブラウザとの転送と同じく
// ダウンロードとアップロードと呼ぶ。
export type DisplayedTransferOperation = "upload" | "download" | "copy" | "move" | "delete";

export function getDisplayedTransferOperation({ direction, operation }: Pick<TransferJob, "direction" | "operation">): DisplayedTransferOperation {
  if (operation === "delete" || operation === "move") return operation;
  if (direction === "upload" || operation === "put") return "upload";
  if (direction === "download" || operation === "get") return "download";
  return "copy";
}

export const transferOperationLabelKeys: Record<DisplayedTransferOperation, MessageKey> = {
  upload: "sftp.manager.upload",
  download: "sftp.manager.download",
  copy: "sftp.manager.operation.copy",
  move: "sftp.manager.operation.move",
  delete: "sftp.delete",
};
