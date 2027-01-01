import { useState } from "react";
import { useTranslate } from "../i18n/context";
import type { KeyInventoryResponse, KeyItem, KeysApi } from "./api";
import { describeBlockers } from "../ui/blockerMessage";
import { trashRefusalMessages } from "./keyRefusals";
import { filesMovedWithKey } from "./organizer";
import { KeyOperationRefused, type RunKeyOperation } from "./useKeyOperation";
import { DeletionUndoRefused, undoableDeletionOf } from "../undo/undoableDeletion";
import { useTellDeleted } from "../undo/useTellDeleted";
import { usePendingAction } from "../ui/usePendingAction";

type KeyTrashOptions = {
  api: KeysApi;
  inventory: KeyInventoryResponse | null;
  refresh: () => Promise<void>;
  runKeyOperation: RunKeyOperation;
  clearFailure: () => void;
};

// useKeyTrash は、鍵をごみ箱へ移す前の確認と、ごみ箱からの復元・完全な削除を扱う。
export function useKeyTrash({ api, inventory, refresh, runKeyOperation, clearFailure }: KeyTrashOptions) {
  const t = useTranslate();
  // ごみ箱へ移したことは、今までは知らせていなかった（ごみ箱の一覧に増えるのが見える）。取り消せるときだけ知らせる。
  const tellDeleted = useTellDeleted({ quietWhenNotUndoable: true });
  const [pendingTrash, setPendingTrash] = useState<KeyItem | null>(null);
  // restoration は、どのエントリの復元を待っているかを、エントリの id で持つ。
  const restoration = usePendingAction<string>();

  const trashMembers = pendingTrash === null ? [] : filesMovedWithKey(inventory?.items ?? [], pendingTrash);

  // cancelTrash は、移動できなかった理由も消す。消さないと、確認のダイアログに出していた理由が後ろのページに出る。
  function cancelTrash() {
    clearFailure();
    setPendingTrash(null);
  }

  async function moveToTrash(keyId: string) {
    const path = pendingTrash?.relativePath ?? keyId;
    await runKeyOperation(async () => {
      const result = await api.trash(keyId);
      setPendingTrash(null);
      await refresh();
      tellDeleted(t("keys.movedToTrash", { path }), undoableDeletionOf(result.undoSeconds, () => restoreMovedKeys(result.entryId)));
    }, "keys.trashFailed", { reasons: trashRefusalMessages });
  }

  // restoreEntry は、ごみ箱のエントリを元のパスへ戻す。元のパスに別のファイルができているなどで戻せなければ、
  // 何も戻さずにその理由の文を返す。
  async function restoreEntry(entryId: string): Promise<string | null> {
    const response = await api.restore(entryId);
    return response.blockers.length > 0 ? describeBlockers(response.blockers, t) : null;
  }

  // restoreMovedKeys は、ごみ箱へ移した鍵を、知らせの［取り消す］で戻す。戻し方はごみ箱の一覧の［復元］と同じで、
  // 一覧は、そのとき出ている画面が読み直す（useDeletionUndone）。
  async function restoreMovedKeys(entryId: string) {
    const blockers = await restoreEntry(entryId);
    if (blockers !== null) throw new DeletionUndoRefused(t("keys.restoreRefused", { blockers }));
  }

  // restore は、前の復元が終わるまで次を始めない。続けて押された2回目は、もう無いエントリを復元しようとして断られ、
  // 復元できたのに失敗と表示される。
  function restore(entryId: string): Promise<void> {
    return restoration.start(entryId, () =>
      runKeyOperation(async () => {
        const blockers = await restoreEntry(entryId);
        if (blockers !== null) throw new KeyOperationRefused("keys.restoreRefused", { blockers });
        await refresh();
      }, "keys.restoreFailed"),
    );
  }

  // purge の失敗は、確認ダイアログ（KeyTrashSection）が自分の中に出すので、画面の通知には
  // 出さない。前の操作の失敗だけを消す。
  async function purge(entryId: string): Promise<boolean> {
    clearFailure();
    try {
      await api.purge(entryId);
    } catch {
      return false;
    }
    await refresh();
    return true;
  }

  return {
    pendingTrash, setPendingTrash, cancelTrash, trashMembers, moveToTrash,
    restoringEntry: restoration.running,
    restore, purge,
  };
}
