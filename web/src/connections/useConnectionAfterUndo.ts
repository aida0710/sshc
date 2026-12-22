import { useCallback, useEffect, useState } from "react";
import type { HostIdentity, Overview } from "../api/config";
import { useDeletionUndone } from "../undo/useDeletionUndone";
import { identityKey } from "./connectionBrowser";
import type { HostSelection } from "./ConnectionTree";
import type { RefreshState } from "./pageState";

type ConnectionAfterUndoOptions = {
  selection: HostSelection | null;
  // loaded は、選んでいる接続先を読み終えているか。
  loaded: boolean;
  editorDirty: boolean;
  refreshState: RefreshState;
  reload: () => Promise<Overview | null>;
  refreshCommittedConnection: () => Promise<void>;
  followCommittedIdentity: (identity: HostSelection) => void;
};

// UndoneOverview は、取り消したあとに読み直した一覧と、そのとき選んでいた接続先である。
type UndoneOverview = { overview: Overview; selection: HostSelection | null };

// useConnectionAfterUndo は、削除を取り消したあとに、一覧と、開いている接続先を読み直す。取り消しは設定ファイルを
// 書き戻すので、開いている接続先を読み直さないと、前のファイルを前提にした保存を sshc エンジンが断る。グループの
// 削除を取り消すと接続先はグループのファイルへ戻るので、選択も戻った先へ追わせる。
//
// 未保存の変更があるあいだは読み直さない。読み直すと下書きをやり直すので、打ったものが消えるためである。保存するか
// 破棄したあとに読み直す。
export function useConnectionAfterUndo({
  selection,
  loaded,
  editorDirty,
  refreshState,
  reload,
  refreshCommittedConnection,
  followCommittedIdentity,
}: ConnectionAfterUndoOptions): void {
  const [undone, setUndone] = useState<UndoneOverview | null>(null);

  useDeletionUndone(useCallback(() => {
    void reload().then((overview) => setUndone(overview === null ? null : { overview, selection }));
  }, [reload, selection]));

  useEffect(() => {
    if (undone === null || editorDirty || refreshState !== "idle") return;
    // 選び直した接続先は、取り消したあとに読んでいる。
    if (selection === null || undone.selection === null || identityKey(undone.selection) !== identityKey(selection)) {
      setUndone(null);
      return;
    }
    const movedTo = identityAfterUndo(undone.overview, selection);
    if (movedTo === null && !loaded) return;
    setUndone(null);
    if (movedTo === null) void refreshCommittedConnection();
    else followCommittedIdentity(movedTo);
  }, [undone, selection, loaded, editorDirty, refreshState, refreshCommittedConnection, followCommittedIdentity]);
}

// identityAfterUndo は、取り消しで selection が別のファイルへ戻ったときの、戻った先である。元の場所にあるときと、
// 同じ名前の接続先がいくつもあって戻った先を決められないときは null。
function identityAfterUndo(overview: Overview, selection: HostSelection): HostIdentity | null {
  const sameAlias = overview.hosts.map((host) => host.identity).filter((identity) => identity.alias === selection.alias);
  if (sameAlias.some((identity) => identity.path === selection.path)) return null;
  return sameAlias.length === 1 ? sameAlias[0]! : null;
}
