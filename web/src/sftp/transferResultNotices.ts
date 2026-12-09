import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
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

// TransferNoticeKind は、知らせの文で言い分ける転送の種類である。2つの接続先のあいだの転送は、コピーか移動。
type TransferNoticeKind = "upload" | "download" | "copy" | "move";

function kindOf(notice: TransferNotice): TransferNoticeKind {
  if (notice.direction !== "remote") return notice.direction;
  return notice.operation === "move" ? "move" : "copy";
}

const kindLabels: Record<TransferNoticeKind, MessageKey> = {
  upload: "sftp.manager.upload",
  download: "sftp.manager.download",
  copy: "sftp.manager.operation.copy",
  move: "sftp.manager.operation.move",
};

// 2件以上の文。種類がそろっていれば、その種類で言い、混ざっていればコピーと移動と同じく「転送」と言う。
const completedManyKeys: Record<"upload" | "download" | "other", MessageKey> = {
  upload: "sftp.notice.completedUploads",
  download: "sftp.notice.completedDownloads",
  other: "sftp.notice.completedTransfers",
};
const failedManyKeys: Record<"upload" | "download" | "other", MessageKey> = {
  upload: "sftp.notice.failedUploads",
  download: "sftp.notice.failedDownloads",
  other: "sftp.notice.failedTransfers",
};

function sharedKind(notices: readonly TransferNotice[]): "upload" | "download" | "other" {
  const kinds = new Set(notices.map(kindOf));
  const [only] = kinds;
  return kinds.size === 1 && (only === "upload" || only === "download") ? only : "other";
}

// completedText は、完了の知らせの文である。1件なら種類と名前を、2件以上なら件数を言う。
export function completedText(t: Translate, notices: readonly TransferNotice[]): string {
  const [only] = notices;
  if (notices.length === 1 && only !== undefined) {
    return t("sftp.notice.completed", { direction: t(kindLabels[kindOf(only)]), name: only.name });
  }
  return t(completedManyKeys[sharedKind(notices)], { count: String(notices.length) });
}

// failedText は、失敗の知らせの文である。1件なら種類と名前と理由を、2件以上なら件数を言い、理由がそろっていれば
// 理由も言う。理由が違うものは、転送の一覧の詳細で読む。
export function failedText(t: Translate, notices: readonly TransferNotice[]): string {
  const [only] = notices;
  if (notices.length === 1 && only !== undefined) {
    return t("sftp.notice.failed", { direction: t(kindLabels[kindOf(only)]), name: only.name, problem: sftpTransferProblemText(t, only.problem) });
  }
  const problems = new Set(notices.map((notice) => notice.problem));
  const [problem] = problems;
  const shared = problems.size === 1 && problem !== undefined ? sftpTransferProblemText(t, problem) : "";
  return t(failedManyKeys[sharedKind(notices)], { count: String(notices.length), problem: shared }).trim();
}
