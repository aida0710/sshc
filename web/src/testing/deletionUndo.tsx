import type { ReactNode } from "react";
import { DeletionUndoToast } from "../undo/DeletionUndoToast";
import { DeletionUndoContext, UndoneDeletionsContext } from "../undo/deletionUndoContext";
import { useDeletionUndo } from "../undo/useDeletionUndo";
import { ToastProvider } from "../ui/ToastProvider";

// WithDeletionUndo は、App と同じく削除の知らせを出す関数を置き、知らせを描く。画面を単体で描くテストで、削除のあとに
// ［取り消す］の付いた知らせが出ることを確かめるためのものである。runTarget を変えると、リモートセッションを
// 替えたときと同じになる。
export function WithDeletionUndo({ runTarget = null, children }: { runTarget?: string | null; children: ReactNode }) {
  return (
    <ToastProvider>
      <DeletionUndoLayer runTarget={runTarget}>{children}</DeletionUndoLayer>
    </ToastProvider>
  );
}

function DeletionUndoLayer({ runTarget, children }: { runTarget: string | null; children: ReactNode }) {
  const deletionUndo = useDeletionUndo(runTarget);
  return (
    <DeletionUndoContext.Provider value={deletionUndo.offerUndo}>
      <UndoneDeletionsContext.Provider value={deletionUndo.undoneDeletions}>{children}</UndoneDeletionsContext.Provider>
      <DeletionUndoToast notice={deletionUndo.notice} onUndo={(id) => void deletionUndo.undoNotice(id)} onDismiss={deletionUndo.dismissNotice} />
    </DeletionUndoContext.Provider>
  );
}
