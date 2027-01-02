import { useCallback, useRef, useState } from "react";
import { toProblem } from "../api/guards";
import type { Translate } from "../i18n/context";
import { useTranslate } from "../i18n/context";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { useToast } from "../ui/useToast";
import type { OfferUndo } from "./deletionUndoContext";
import { DeletionUndoRefused } from "./undoableDeletion";

// DeletionUndoNotice は、出している削除の知らせである。undoUntil は取り消せなくなる時刻（ミリ秒）。
export type DeletionUndoNotice = { id: number; message: string; undoUntil: number; undo: () => Promise<void> };

const secondMilliseconds = 1000;

// unreachedCode は、sshc エンジンの答えが無い失敗（届かなかったなど）に toProblem が付ける code である。
const unreachedCode = "request_failed";

// notUndoableCodes は、もう一度頼んでも同じ理由で断られる code である。not_found は、ごみ箱へ移した鍵を、ごみ箱の一覧から
// 先に復元したか完全に削除したときに返る。
const notUndoableCodes: ReadonlySet<string> = new Set(["changed_after_deletion", "undo_unavailable", "not_found"]);

// useDeletionUndo は、削除の知らせと、その［取り消す］を持つ。App に1つ置く。
//
// 知らせは最後の削除の1つだけにする。続けて消すと、新しい削除は前の削除が書いたファイル（同じ設定のファイルや
// metadata.json）を多くの場合に書くので、前の削除はもう取り消せない（エンジンが changed_after_deletion で断る）。
// 押しても断られる知らせを並べない。リモートセッションを替えたら消す。知らせはそのエンジンの削除のもので、
// 替えた先の画面には関係しない。エンジンに届かなかったときのように、もう一度頼めば取り消せる失敗なら、知らせを出し直す。
//
// onUndone は、取り消したあとに App が呼ぶ読み直しである。画面は undoneDeletions（取り消した数）が増えたら読み直す。
export function useDeletionUndo(runTarget: string | null, onUndone?: () => void) {
  const t = useTranslate();
  const showToast = useToast();
  const [notice, setNotice] = useState<DeletionUndoNotice | null>(null);
  // undoingId は、取り消すよう頼んで答えを待っている削除である。そのあいだは知らせを出さず、二度押せないようにする。
  const [undoingId, setUndoingId] = useState<number | null>(null);
  const [undoneDeletions, setUndoneDeletions] = useState(0);
  const serial = useRef(0);

  const [shownRunTarget, setShownRunTarget] = useState(runTarget);
  if (shownRunTarget !== runTarget) {
    setShownRunTarget(runTarget);
    setNotice(null);
  }

  const offerUndo = useCallback<OfferUndo>((message, deletion) => {
    serial.current += 1;
    setNotice({ id: serial.current, message, undoUntil: Date.now() + deletion.undoSeconds * secondMilliseconds, undo: deletion.undo });
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotice((current) => (current?.id === id ? null : current));
  }, []);

  // undoNotice は、知らせの削除を取り消す。
  const undoNotice = useCallback(async (id: number) => {
    if (notice?.id !== id) return;
    setUndoingId(id);
    try {
      await notice.undo();
      dismissNotice(id);
      setUndoneDeletions((count) => count + 1);
      onUndone?.();
      showToast(t("deletionUndo.undone"), { tone: "success" });
    } catch (error) {
      if (!canAskAgain(error) || notice.undoUntil <= Date.now()) dismissNotice(id);
      showToast(undoFailureMessage(t, error));
    } finally {
      // 待っているあいだに別の削除の［取り消す］を押していれば、そちらの印は残す。
      setUndoingId((current) => (current === id ? null : current));
    }
  }, [dismissNotice, notice, onUndone, showToast, t]);

  return { notice: notice?.id === undoingId ? null : notice, undoneDeletions, offerUndo, dismissNotice, undoNotice };
}

// canAskAgain は、もう一度頼めば取り消せるかもしれない失敗かである。
function canAskAgain(error: unknown): boolean {
  return !(error instanceof DeletionUndoRefused) && !notUndoableCodes.has(toProblem(error).code);
}

// undoFailureMessage は、取り消しを断られた理由の文である。sshc エンジンが断った理由は、保存を断ったときと同じ表で
// 文にする（changed_after_deletion などもそこにある）。sshc エンジンに届かなかったときは、取り消せなかったとだけ言う。
function undoFailureMessage(t: Translate, error: unknown): string {
  if (error instanceof DeletionUndoRefused) return error.message;
  const problem = toProblem(error);
  return problem.code === unreachedCode ? t("deletionUndo.failed") : saveProblemMessage(problem, t);
}
