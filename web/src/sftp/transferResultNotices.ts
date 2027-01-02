import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { getDisplayedTransferOperation, transferOperationLabelKeys, type DisplayedTransferOperation } from "./displayedTransferOperation";
import { sftpTransferProblemText } from "./sftpProblemText";
import { transferNoticeId, type ManagedTransferJob, type TransferNotice } from "./transferLedger";

// 転送の完了と失敗を、画面に出す知らせにまとめる。完了はまとめて短い知らせ（トースト）で1回だけ言い、失敗は
// ユーザーが閉じるか再実行するまで1つの知らせに残す（TransferNotifications）。

// 動いている転送の状態。まとまり（batch）にこれが残るあいだは、そのまとまりの完了をまだ知らせない。
const movingStatuses: ReadonlySet<ManagedTransferJob["status"]> = new Set(["queued", "running", "reconnecting"]);

// unfinishedBatches は、まだ動いている転送があるまとまりの id を、並べて返す。
export function unfinishedBatches(jobs: readonly ManagedTransferJob[]): string[] {
  return [...new Set(jobs.filter((job) => movingStatuses.has(job.status)).map((job) => job.batchId))].sort();
}

// currentFailures は、今も失敗のままの転送の、その回の失敗の知らせの id を、並べて返す。
export function currentFailures(jobs: readonly ManagedTransferJob[]): string[] {
  return jobs.filter((job) => job.status === "failed").map(transferNoticeId).sort();
}

// settledCompletions は、知らせてよい完了である。同じまとまりにまだ動いている転送があれば、そのまとまりの完了は
// 待たせる。まとまりがそろったときに1回で知らせ、大きなフォルダで知らせが出続けないようにするためである。
export function settledCompletions(notices: readonly TransferNotice[], unfinished: ReadonlySet<string>): TransferNotice[] {
  return notices.filter((notice) => notice.status === "completed" && !unfinished.has(notice.batchId));
}

// shownFailures は、失敗の知らせに出す失敗である。転送の一覧で再実行した転送と、一覧から消した転送の失敗は出さない。
export function shownFailures(notices: readonly TransferNotice[], failing: ReadonlySet<string>): TransferNotice[] {
  return notices.filter((notice) => notice.status === "failed" && failing.has(notice.id));
}

// 2件以上の文。種類がそろっていて、その種類の文があればそれで言い、混ざっているものと、コピーと移動は「転送」と言う。
type ManyTransfersKeys = Partial<Record<DisplayedTransferOperation, MessageKey>> & { transfers: MessageKey };
const completedManyKeys: ManyTransfersKeys = {
  upload: "sftp.notice.completedUploads",
  download: "sftp.notice.completedDownloads",
  transfers: "sftp.notice.completedTransfers",
};
const failedManyKeys: ManyTransfersKeys = {
  upload: "sftp.notice.failedUploads",
  download: "sftp.notice.failedDownloads",
  delete: "sftp.notice.failedDeletions",
  transfers: "sftp.notice.failedTransfers",
};

function manyTransfersKey(keys: ManyTransfersKeys, notices: readonly TransferNotice[]): MessageKey {
  const operations = new Set(notices.map(getDisplayedTransferOperation));
  const [only] = operations;
  return (operations.size === 1 && only !== undefined ? keys[only] : undefined) ?? keys.transfers;
}

function operationLabel(t: Translate, notice: TransferNotice): string {
  return t(transferOperationLabelKeys[getDisplayedTransferOperation(notice)]);
}

// completedText は、完了の知らせの文である。1件なら種類と名前を、2件以上なら件数を言う。
export function completedText(t: Translate, notices: readonly TransferNotice[]): string {
  const [only] = notices;
  if (notices.length === 1 && only !== undefined) {
    return t("sftp.notice.completed", { direction: operationLabel(t, only), name: only.name });
  }
  return t(manyTransfersKey(completedManyKeys, notices), { count: String(notices.length) });
}

// failedText は、失敗の知らせの文である。1件なら種類と名前と理由を、2件以上なら件数を言い、理由がそろっていれば
// 理由も言う。理由が違うものは、転送の一覧の詳細で読む。
export function failedText(t: Translate, notices: readonly TransferNotice[]): string {
  const [only] = notices;
  if (notices.length === 1 && only !== undefined) {
    return t("sftp.notice.failed", { direction: operationLabel(t, only), name: only.name, problem: sftpTransferProblemText(t, only) });
  }
  const problems = new Set(notices.map((notice) => sftpTransferProblemText(t, notice)));
  const [problem = ""] = problems;
  const shared = problems.size === 1 ? problem : "";
  return t(manyTransfersKey(failedManyKeys, notices), { count: String(notices.length), problem: shared }).trim();
}
