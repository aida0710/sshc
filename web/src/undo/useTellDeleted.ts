import { useCallback, useContext } from "react";
import { useToast } from "../ui/useToast";
import { DeletionUndoContext } from "./deletionUndoContext";
import type { UndoableDeletion } from "./undoableDeletion";

// useTellDeleted は、削除できたことを伝える関数を返す。取り消せる削除なら［取り消す］の付いた知らせ、そうでなければ
// （取り消せる時間がオフのとき）今までどおりの短い知らせを出す。両方は出さない。同じ文が2つ並ぶため。
// quietWhenNotUndoable なら、取り消せない削除は知らせない（今まで削除を知らせていなかった画面のため）。
export function useTellDeleted({ quietWhenNotUndoable = false } = {}): (message: string, deletion: UndoableDeletion | null) => void {
  const offerUndo = useContext(DeletionUndoContext);
  const showToast = useToast();
  return useCallback((message, deletion) => {
    if (deletion !== null && offerUndo !== null) offerUndo(message, deletion);
    else if (!quietWhenNotUndoable) showToast(message, { tone: "success" });
  }, [offerUndo, quietWhenNotUndoable, showToast]);
}
