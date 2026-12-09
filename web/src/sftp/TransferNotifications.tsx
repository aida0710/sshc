import { useSftpTransferManager } from "./useSftpTransferManager";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslate, type Translate } from "../i18n/context";
import { showBrowserNotification } from "../ui/browserNotifications";
import { notifiesTransfersNatively } from "../android/native";
import { type TransferNotice } from "./transferManager";
import { completedText, currentFailures, failedText, shownFailures, unfinishedBatches } from "./transferResultNotices";
import { TransferFailureNotice } from "./TransferFailureNotice";
import { useTransferCompletionToast } from "./useTransferCompletionToast";
import { useTransferControl } from "./useTransferControl";

export function notifyBackgroundTransfers({ notices, delivered, t, hidden = document.hidden }: {
  notices: readonly TransferNotice[];
  delivered: Set<string>;
  t: Translate;
  hidden?: boolean;
}): void {
  for (const notice of notices) {
    if (delivered.has(notice.id)) continue;
    delivered.add(notice.id);
    if (!hidden || notifiesTransfersNatively()) continue;
    showBrowserNotification({
      title: "sshc",
      body: notice.status === "completed" ? completedText(t, [notice]) : failedText(t, [notice]),
      tag: `sshc-transfer-${notice.jobId}`,
    });
  }
}

// idSetOf は、改行でつないだ id の並び（useSyncExternalStore が比べられる文字列）を、集合に戻す。
function idSetOf(joined: string): ReadonlySet<string> {
  return new Set(joined === "" ? [] : joined.split("\n"));
}

// TransferNotifications は、転送の完了と失敗を知らせる。完了は短い知らせ（useTransferCompletionToast）で言って
// 消し、失敗は閉じるか再実行するまで1つの知らせ（TransferFailureNotice）に残す。このタブを見ていないあいだは、
// 転送ごとにブラウザの通知も出す（notifyBackgroundTransfers）。
export function TransferNotifications() {
  const sftpTransferManager = useSftpTransferManager();
  const t = useTranslate();
  const notices = useSyncExternalStore(sftpTransferManager.subscribeNotices, sftpTransferManager.getNoticeSnapshot);
  // 転送の一覧は進み具合のたびに変わるので、知らせが読む部分だけを文字列にして、変わったときだけ描き直す。
  const unfinishedKey = useSyncExternalStore(sftpTransferManager.subscribe, () => unfinishedBatches(sftpTransferManager.getSnapshot()).join("\n"));
  const failingKey = useSyncExternalStore(sftpTransferManager.subscribe, () => currentFailures(sftpTransferManager.getSnapshot()).join("\n"));
  const unfinished = useMemo(() => idSetOf(unfinishedKey), [unfinishedKey]);
  const failures = useMemo(() => shownFailures(notices, idSetOf(failingKey)), [failingKey, notices]);
  const delivered = useRef(new Set<string>());
  // 裏のタブの通知は、完了の知らせが知らせた完了を外す前に出す。
  useEffect(() => {
    notifyBackgroundTransfers({ notices, delivered: delivered.current, t });
  }, [notices, t]);
  const dismissNotices = useCallback((ids: readonly string[]) => sftpTransferManager.dismissNotices(ids), [sftpTransferManager]);
  useTransferCompletionToast({ notices, unfinished, dismissNotices });

  const { problem, runControl, dismissProblem } = useTransferControl();
  const [retrying, setRetrying] = useState(false);
  // retry は、知らせに出している失敗の転送を再実行する。再実行できた転送は失敗でなくなるので、知らせから外れる
  // （shownFailures）。今は再実行できない転送（つながっていない接続先など）は、失敗のまま知らせに残る。断られたら、
  // 理由を添える。
  async function retry() {
    setRetrying(true);
    await runControl(async () => {
      await Promise.all(failures.map((failure) => sftpTransferManager.retry(failure.jobId)));
    });
    setRetrying(false);
  }
  function dismiss() {
    dismissProblem();
    dismissNotices(failures.map((failure) => failure.id));
  }
  return <TransferFailureNotice failures={failures} retrying={retrying} problem={problem} onRetry={() => void retry()} onDismiss={dismiss} />;
}
