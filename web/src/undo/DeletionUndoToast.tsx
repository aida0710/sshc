import { useCallback } from "react";
import { FloatNoticeLayer } from "../ui/FloatNoticeLayer";
import { UndoNoticeCard } from "../ui/UndoNoticeCard";
import type { DeletionUndoNotice } from "./useDeletionUndo";

// DeletionUndoToast は、削除したことと［取り消す］を知らせで出す。出すのは、削除したエンジンが答えた取り消せる
// 時間のあいだだけである。閉じたセッションの知らせと同じ形と置き場所にする（UndoNoticeCard）。
export function DeletionUndoToast({ notice, onUndo, onDismiss }: {
  notice: DeletionUndoNotice | null;
  onUndo: (id: number) => void;
  onDismiss: (id: number) => void;
}) {
  const id = notice?.id;
  const dismiss = useCallback(() => {
    if (id !== undefined) onDismiss(id);
  }, [id, onDismiss]);
  return (
    <FloatNoticeLayer>{notice === null ? null : (
      <UndoNoticeCard
        key={notice.id}
        undoUntil={notice.undoUntil}
        onUndo={() => onUndo(notice.id)}
        onDismiss={dismiss}
        marker={{ "data-deletion-undo-toast": String(notice.id) }}
      >
        <span title={notice.message} className="block truncate">{notice.message}</span>
      </UndoNoticeCard>
    )}</FloatNoticeLayer>
  );
}
