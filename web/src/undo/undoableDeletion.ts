// UndoableDeletion は、エンジンが取り消せると答えた削除である。undoSeconds は、答えたエンジンの設定の取り消せる
// 時間である（画面のプリセットではなく、削除したエンジンの設定で決める。リモートセッションでは両者が違うことがある）。
// undo は削除を取り消す。断られたら投げる。取り消したあとの読み直しは、出ている画面がする（useDeletionUndone）。
export type UndoableDeletion = { undoSeconds: number; undo: () => Promise<void> };

// undoableDeletionOf は、削除の答えの undoSeconds が取り消せると言っていれば、undo で取り消せる削除を返す。
// 取り消せる時間がオフなら、エンジンは undoSeconds を答えない。
export function undoableDeletionOf(undoSeconds: number | undefined, undo: () => Promise<void>): UndoableDeletion | null {
  return undoSeconds === undefined || undoSeconds <= 0 ? null : { undoSeconds, undo };
}

// DeletionOutcome は、削除の保存の結果である。消せなかったら deleted は false で、理由は保存の処理が画面に出す。
export type DeletionOutcome = { deleted: false } | { deleted: true; undoable: UndoableDeletion | null };

export const notDeleted: DeletionOutcome = { deleted: false };

// DeletionUndoRefused は、取り消しを断られたことを、画面に出す文と一緒に投げる。エンジンの Problem の code では
// 理由を言えない断り（ごみ箱から戻せない鍵など）に使う。
export class DeletionUndoRefused extends Error {}
