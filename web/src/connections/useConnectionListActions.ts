import { useMemo, useState } from "react";
import { isGroupOrDescendant } from "../rules/groupPath";
import type { HostEntry, HostIdentity, Overview } from "../api/config";
import { useTranslate } from "../i18n/context";
import type { ActionMenuItem } from "../ui/ActionMenu";
import { useToast } from "../ui/useToast";
import { identityKey } from "./connectionBrowser";
import { duplicateAliasOf } from "./duplicateAlias";
import { groupAfterRename } from "./connectionMoves";
import { belongsToGroup, buildGroupTree, decorateHosts, type DecoratedHost, type GroupNode } from "./connectionTreeIndex";
import { listedGroups, listSections, sortedForList, type SortOrder } from "./connectionListOrder";
import { ordersAfterMove, type MoveDirection } from "./groupOrder";
import type { HostSelection, Scope } from "./ConnectionTree";
import type { GroupDialogState } from "./GroupDialogs";
import { listGroups } from "./groupListing";
import { emptyMultiSelection, type MultiSelection } from "./multiSelection";
import type { DeletionOutcome } from "../undo/undoableDeletion";
import type { NavigateLocationOptions } from "../routing/useSectionRoute";

type ConnectionListActionsOptions = {
  overview: Overview | null;
  // editorBesideList は、絞り込んだグループの編集を、一覧の横に出すかである。出さなければ、［編集］で開いたときだけ出す。
  editorBesideList: boolean;
  // groupDraftDirty は、グループの編集に保存していない変更があるかである。横に出せなくなっても、編集を閉じずに残す。
  // 並べ替えと非表示は、編集しているグループの設定も書き換え、編集欄が保存済みの値で作り直されるので、そのあいだは止める。
  // 接続先の名前の変更も、その接続先を既定の踏み台にしているグループの設定を書き換えるので、同じく止める。
  groupDraftDirty: boolean;
  // connectionReplacesList は、接続先の編集か作成が、一覧の代わりに出ているかである。
  connectionReplacesList: boolean;
  // onReturnToList は、一覧の代わりに出ているものを閉じて、一覧へ戻る。
  onReturnToList: () => void;
  selection: HostSelection | null;
  // editingGroup は、「…」の［編集］で開いたグループ（URL が決める）。
  editingGroup: string | null;
  // movesDisabled は、開いている接続先に未保存の下書きがあるか、読み直しているあいだかである。グループの作成・並べ替え・
  // 非表示も止める。入口のファイルを書き換えることがあり、開いている接続先を読み直さないと次に保存できなくなるが、
  // 読み直すと下書きが消えるため。
  movesDisabled: boolean;
  clearTarget: () => void;
  // onEditGroup は、グループの編集欄を開く。名前を変えたグループを追うときは、今の履歴の項目を置き換える。
  onEditGroup: (name: string, options?: NavigateLocationOptions) => void;
  onCloseGroupEditor: () => void;
  // グループの絞り込みや編集欄を切り替える前に、保存していない下書きを捨ててよいかを確かめる。
  // connectionDraft が true なら、開いている接続先の下書きも対象にする（接続先を閉じるため）。
  confirmBeforeLeaving: (proceed: () => void, options: { connectionDraft: boolean }) => void;
  onOpenSSHSession: (alias: string) => Promise<void>;
  // onOpenSSHSessions は、選んだ接続先やグループの接続先を、渡した順にまとめて開く。
  onOpenSSHSessions: (aliases: readonly string[]) => Promise<void>;
  // sessionsLeft は、あといくつセッションを開けるか。エンジンが上限を言うまでは null。
  sessionsLeft: number | null;
  // 一括の移動は保存できたか、削除は削除の結果を返す。保存できたときだけ選択を解く。
  moveConnections: (hosts: readonly HostIdentity[], group: string) => Promise<boolean>;
  deleteConnections: (hosts: readonly HostIdentity[]) => Promise<DeletionOutcome>;
  // 保存できたかを返す。
  duplicateConnection: (host: HostIdentity) => Promise<boolean>;
  reorderGroups: (orders: ReadonlyMap<string, number>) => Promise<boolean>;
  setGroupHidden: (name: string, hidden: boolean) => Promise<boolean>;
};

// siblingsOf は、グループと同じ親の下に並ぶグループの名前を、表示の順に返す。
function siblingsOf(nodes: readonly GroupNode[], name: string): string[] | null {
  if (nodes.some((node) => node.name === name)) return nodes.map((node) => node.name);
  for (const node of nodes) {
    const found = siblingsOf(node.children, name);
    if (found !== null) return found;
  }
  return null;
}

// useConnectionListActions は、Connections の一覧で選んでいるもの（グループの絞り込み、複数選択）と、
// 一覧の「…」や帯から開くダイアログの状態を持つ。ダイアログで確かめたあとの書き込みは呼び手の関数を使う。
export function useConnectionListActions({
  overview,
  editorBesideList,
  groupDraftDirty,
  connectionReplacesList,
  onReturnToList,
  selection,
  editingGroup: groupInLocation,
  movesDisabled,
  clearTarget,
  onEditGroup,
  onCloseGroupEditor,
  confirmBeforeLeaving,
  onOpenSSHSession,
  onOpenSSHSessions,
  sessionsLeft,
  moveConnections,
  deleteConnections,
  duplicateConnection,
  reorderGroups,
  setGroupHidden,
}: ConnectionListActionsOptions) {
  const t = useTranslate();
  const showToast = useToast();
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  const [checked, setChecked] = useState<MultiSelection>(emptyMultiSelection);
  const [selectionMode, setSelectionMode] = useState(false);
  const [groupDialog, setGroupDialog] = useState<GroupDialogState | null>(null);
  const [moving, setMoving] = useState<HostEntry[] | null>(null);
  const [deleting, setDeleting] = useState<HostEntry[] | null>(null);
  const [renamingConnection, setRenamingConnection] = useState<HostEntry | null>(null);
  const [sortOrder, setSortOrder] = useState<SortOrder>("name");

  const groupListings = useMemo(() => (overview === null ? [] : listGroups(overview)), [overview]);
  const decorated = useMemo(() => (overview === null ? [] : decorateHosts(overview)), [overview]);
  const groupTree = useMemo(() => (overview === null ? [] : buildGroupTree(overview, decorated)), [decorated, overview]);
  // listOrder は、すべての接続先を一覧に出したときの上からの順。まとめて開くときは、この順で開く。
  const listOrder = useMemo(
    () => listSections({ items: sortedForList(decorated, sortOrder), groups: listedGroups(groupTree), scope: { kind: "all" } })
      .flatMap((section) => section.items),
    [decorated, groupTree, sortOrder],
  );
  const hostsByKey = useMemo(
    () => new Map((overview?.hosts ?? []).filter((host) => host.identity.alias !== "").map((host) => [identityKey(host.identity), host])),
    [overview],
  );
  const checkedHosts = [...checked.keys].flatMap((key) => {
    const host = hostsByKey.get(key);
    return host === undefined ? [] : [host];
  });
  // 消えたグループを指す URL では、編集欄を開かずに一覧を出す。
  const editingGroup = overview?.groups.some((group) => group.name === groupInLocation) === true ? groupInLocation : null;
  // 編集を一覧の横に出せれば、グループを選んで接続先を開いていないあいだ、そのグループを出す。
  const groupEditorName = editingGroup ?? ((editorBesideList || groupDraftDirty) && selection === null && scope.kind === "group" ? scope.name : null);

  // 一覧の代わりに編集が出ているあいだは、閉じて一覧へ戻る。戻らないと、絞り込みを変えても画面が何も変わらない。
  function changeScope(next: Scope) {
    confirmBeforeLeaving(() => {
      setScope(next);
      if (editingGroup !== null) onCloseGroupEditor();
      else if (connectionReplacesList) onReturnToList();
    }, { connectionDraft: connectionReplacesList });
  }

  // 名前を変えたグループ（とその下のグループ）を絞り込んだり編集したりしていたら、新しい名前へ追わせる。
  function followGroupRename(from: string, to: string) {
    if (scope.kind === "group") {
      const renamed = groupAfterRename(scope.name, from, to);
      if (renamed !== null) setScope({ kind: "group", name: renamed });
    }
    const renamedInLocation = groupInLocation === null ? null : groupAfterRename(groupInLocation, from, to);
    if (renamedInLocation !== null) onEditGroup(renamedInLocation, { replace: true });
  }

  // 消したグループ（とその下のグループ）を絞り込んだり編集したりしていたら、すべての接続先へ戻す。
  function forgetDeletedGroup(name: string) {
    const removed = (group: string) => isGroupOrDescendant(group, name);
    if (scope.kind === "group" && removed(scope.name)) setScope({ kind: "all" });
    if (groupInLocation !== null && removed(groupInLocation)) onCloseGroupEditor();
  }

  function clearChecked() {
    setChecked(emptyMultiSelection);
    setSelectionMode(false);
  }

  function openGroupEditor(name: string) {
    confirmBeforeLeaving(() => {
      setScope({ kind: "group", name });
      clearChecked();
      // 絞り込んだグループの編集が一覧の横に出るなら、URL には入れない。
      if (!editorBesideList) onEditGroup(name);
      else if (selection !== null) clearTarget();
    }, { connectionDraft: true });
  }

  // connectAllProblem は、count 件をまとめて開けない理由。開けるなら undefined。
  function connectAllProblem(count: number): string | undefined {
    return sessionsLeft !== null && count > sessionsLeft ? t("tree.connectAllOverLimit", { count: sessionsLeft }) : undefined;
  }

  // connectAll は、wanted に当たる接続先を一覧の順に開く。同じ名前の接続先は1つだけ開く。開くとターミナルへ移るので、
  // 保存していない下書きがあれば、先に捨ててよいかを確かめる。
  function connectAll(wanted: (item: DecoratedHost) => boolean) {
    const aliases = [...new Set(listOrder.filter(wanted).map((item) => item.host.identity.alias))];
    if (aliases.length === 0 || connectAllProblem(aliases.length) !== undefined) return;
    confirmBeforeLeaving(() => void onOpenSSHSessions(aliases), { connectionDraft: true });
  }

  const groupDraftProblem = groupDraftDirty ? t("settings.saveOrDiscardFirst") : undefined;

  // groupActionItems は、グループの「…」に並べる操作。グループの編集欄の中の「…」には［編集］を出さない。
  function groupActionItems(name: string, { inEditor = false }: { inEditor?: boolean } = {}): ActionMenuItem[] {
    const memberCount = groupListings.find((group) => group.name === name)?.count ?? 0;
    const edit: ActionMenuItem[] = inEditor ? [] : [{ label: t("tree.editGroup"), onSelect: () => openGroupEditor(name) }];
    const siblings = siblingsOf(groupTree, name) ?? [name];
    const move = (direction: MoveDirection) => {
      const orders = ordersAfterMove(siblings, name, direction);
      if (orders !== null) void reorderGroups(orders);
    };
    const hidden = overview?.metadata.groups?.find((group) => group.name === name)?.hidden === true;
    // 直下に接続先があるグループを隠すと、その接続先も一覧から見えなくなるので、隠せるのは入れ物のグループだけ。
    const directMembers = overview?.hosts.filter((host) => host.identity.alias !== "" && (host.group ?? "") === name).length ?? 0;
    const members = new Set(decorated.filter((item) => belongsToGroup(item, name)).map((item) => item.host.identity.alias)).size;
    const connectProblem = connectAllProblem(members);
    const settingsDisabled = movesDisabled || groupDraftDirty;
    return [
      {
        label: t("tree.connectAll"),
        onSelect: () => connectAll((item) => belongsToGroup(item, name)),
        disabled: members === 0 || connectProblem !== undefined,
        title: connectProblem,
      },
      { label: t("tree.newSubgroup"), onSelect: () => setGroupDialog({ kind: "create", parent: name }), disabled: movesDisabled },
      { label: t("tree.rename"), onSelect: () => setGroupDialog({ kind: "rename", name }), disabled: movesDisabled },
      ...edit,
      { label: t("tree.moveGroupUp"), onSelect: () => move("up"), disabled: siblings[0] === name || settingsDisabled, title: groupDraftProblem },
      { label: t("tree.moveGroupDown"), onSelect: () => move("down"), disabled: siblings.at(-1) === name || settingsDisabled, title: groupDraftProblem },
      hidden
        ? { label: t("tree.showGroup"), onSelect: () => void setGroupHidden(name, false), disabled: settingsDisabled, title: groupDraftProblem }
        : {
          label: t("tree.hideGroup"),
          onSelect: () => void setGroupHidden(name, true),
          disabled: directMembers > 0 || settingsDisabled,
          title: directMembers > 0 ? t("tree.hideNeedsEmptyGroup") : groupDraftProblem,
        },
      { label: t("tree.deleteEllipsis"), tone: "danger", onSelect: () => setGroupDialog({ kind: "delete", name, memberCount }), disabled: movesDisabled },
    ];
  }

  function connectionActionItems(host: HostEntry): ActionMenuItem[] {
    return [
      { label: t("tree.connect"), onSelect: () => void onOpenSSHSession(host.identity.alias) },
      { label: t("tree.rename"), onSelect: () => setRenamingConnection(host), disabled: movesDisabled || groupDraftDirty, title: groupDraftProblem },
      { label: t("tree.duplicate"), onSelect: () => void duplicateAndTell(host.identity), disabled: movesDisabled },
      { label: t("tree.moveToGroup"), onSelect: () => setMoving([host]), disabled: movesDisabled },
      { label: t("tree.deleteEllipsis"), tone: "danger", onSelect: () => setDeleting([host]), disabled: movesDisabled },
    ];
  }

  // 「…」の［複製］はダイアログを開かず、一覧のどこに増えたかも見えにくいので、できたら知らせる。
  async function duplicateAndTell(host: HostIdentity) {
    if (!(await duplicateConnection(host))) return;
    showToast(t("conn.duplicated", { alias: host.alias, copy: duplicateAliasOf(host.alias) }), { tone: "success" });
  }

  // moveChosenTo と deleteChosen は、ダイアログを開いたまま保存し、保存できたか（deleteChosen は削除の結果）を
  // 返す。閉じるのは呼び手。
  async function moveChosenTo(group: string): Promise<boolean> {
    const saved = await moveConnections((moving ?? []).map((host) => host.identity), group);
    if (saved) clearChecked();
    return saved;
  }

  async function deleteChosen(): Promise<DeletionOutcome> {
    const outcome = await deleteConnections((deleting ?? []).map((host) => host.identity));
    if (outcome.deleted) clearChecked();
    return outcome;
  }

  return {
    scope,
    changeScope,
    followGroupRename,
    forgetDeletedGroup,
    checked,
    setChecked,
    checkedHosts,
    clearChecked,
    sortOrder,
    setSortOrder,
    connectChecked: () => connectAll((item) => checked.keys.has(item.key)),
    connectCheckedProblem: connectAllProblem(new Set(checkedHosts.map((host) => host.identity.alias)).size),
    selectionMode,
    setSelectionMode,
    editingGroup,
    groupEditorName,
    groupListings,
    groupActionItems,
    connectionActionItems,
    groupDialog,
    openCreateGroup: (parent: string) => setGroupDialog({ kind: "create", parent }),
    closeGroupDialog: () => setGroupDialog(null),
    moving,
    chooseMoveTarget: (hosts: HostEntry[]) => setMoving(hosts),
    closeMove: () => setMoving(null),
    moveChosenTo,
    deleting,
    confirmDeleting: (hosts: HostEntry[]) => setDeleting(hosts),
    closeDelete: () => setDeleting(null),
    deleteChosen,
    renamingConnection,
    closeConnectionRename: () => setRenamingConnection(null),
  };
}

export type ConnectionListActions = ReturnType<typeof useConnectionListActions>;
