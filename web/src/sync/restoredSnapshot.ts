import type { SyncBucketStatus, SyncHistory, SyncStatus } from "../api/sync";

type SyncReads = {
  // lastOperation は、最後に成功した送信か適用。
  lastOperation: SyncStatus["lastOperation"];
  // bucket と history は、まだ読めていなければ null。
  bucket: SyncBucketStatus | null;
  history: SyncHistory | null;
};

// holdsUnsentRestore は、履歴から過去のスナップショットを復元したまま、リモートの最新が変わっていないかを返す。復元は
// ローカルの変更に数えないので、このあいだの［送信］には送るものが無く、復元した内容を送れるのは強制送信だけである。
//
// sshcエンジンは復元したことを答えないので、最後に適用したスナップショットを、作成日時で履歴から探して見分ける
// （internal/remotesync/restored_snapshot_test.go）。
export function holdsUnsentRestore({ lastOperation, bucket, history }: SyncReads): boolean {
  if (lastOperation?.kind !== "apply" || bucket === null || history === null) return false;
  // ふつうに受信したスナップショットも、ほかのマシンが次を送信すると、過去のものになる。リモートの最新を確認済みのときだけ、
  // 復元したと言える。
  if (!bucket.localIsLive) return false;
  // 履歴は開いたときと操作のあとにだけ読む。そのあとに自動同期が送受信していれば、履歴も最後の操作も古い。
  if (bucket.history[0]?.key !== history.revisions[0]?.key) return false;
  const applied = history.revisions.filter((revision) => revision.createdAt === lastOperation.summary.createdAt);
  return applied.length > 0 && applied.every((revision) => revision.relation !== "head");
}
