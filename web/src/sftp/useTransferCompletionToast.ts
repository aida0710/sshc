import { useEffect, useRef } from "react";
import { useTranslate } from "../i18n/context";
import { toastVisibleMs } from "../ui/ToastProvider";
import { useToast } from "../ui/useToast";
import type { TransferNotice } from "./transferLedger";
import { completedText, settledCompletions } from "./transferResultNotices";

// 転送の完了の知らせ（トースト）の key。続いた完了を、出ている同じ知らせに数え直す。
const completionToastKey = "sftp-transfer-completed";

// useTransferCompletionToast は、転送の完了を、ほかの済んだ操作と同じ短い知らせ（トースト）で知らせ、同じ時間で
// 消す。まとまり（batch）の転送は、全部が終わってから1回で言う。知らせが出ているあいだに続いた完了は、まとまりが
// 違っても同じ知らせに数を足す（「4件のアップロードが完了しました」）。知らせた完了は、転送の管理の知らせから外す。
// 転送の一覧には、完了した転送が今までどおり残る。
export function useTransferCompletionToast({ notices, unfinished, dismissNotices }: {
  notices: readonly TransferNotice[];
  // unfinished は、まだ動いている転送があるまとまりの id（unfinishedBatches）。
  unfinished: ReadonlySet<string>;
  dismissNotices: (ids: readonly string[]) => void;
}): void {
  const t = useTranslate();
  const showToast = useToast();
  // shown は、出ている知らせが数えている完了と、その知らせが消える時刻。
  const shown = useRef<{ notices: readonly TransferNotice[]; until: number }>({ notices: [], until: 0 });
  useEffect(() => {
    const settled = settledCompletions(notices, unfinished);
    if (settled.length === 0) return;
    const now = Date.now();
    const together = now < shown.current.until ? [...shown.current.notices, ...settled] : settled;
    shown.current = { notices: together, until: now + toastVisibleMs };
    showToast(completedText(t, together), { tone: "success", key: completionToastKey });
    dismissNotices(settled.map((notice) => notice.id));
  }, [dismissNotices, notices, showToast, t, unfinished]);
}
