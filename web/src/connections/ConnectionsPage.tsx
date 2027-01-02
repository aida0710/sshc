import { useEngineApis } from "../shell/engineApis";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { toProblem } from "../api/guards";
import {
  hostMetadataEditRequest,
  type CreateConnectionResponse,
  type HostDetail,
  type HostEntry,
  type Overview,
} from "../api/config";
import type { ActionMenuItem } from "../ui/ActionMenu";
import { ConnectionListPane } from "./ConnectionListPane";
import { sectionPath } from "../routing/sectionRoute";
import { ConnectionStartTiles } from "./ConnectionStartTiles";
import { hasNothingToList } from "./connectionTreeIndex";
import { useToast } from "../ui/useToast";
import { useTellDeleted } from "../undo/useTellDeleted";
import { usePendingResult } from "../ui/usePendingResult";
import { ColumnResizeHandle } from "../ui/ColumnResizeHandle";
import { useColumnWidth } from "../ui/useColumnWidth";
import { MissingConnection, NoConnectionSelected } from "./DetailPlaceholders";
import { useOverlays, useSaveFeedback } from "./pageState";
import { HostDetailPanel } from "./HostDetail";
import { CreateConnectionPane } from "./CreateConnectionPane";
import { creationDraftName, type CreateConnectionDraft, type CreationPrerequisite } from "./createConnectionDraft";
import { NoticeList } from "./NoticeList";
import { configurationNoticesOf } from "./noticeKinds";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { groupDefaultValue } from "./groupDefaults";
import { OrphanPanel } from "./OrphanPanel";
import { GroupFolderNotices } from "./GroupFolderNotices";
import { useTranslate } from "../i18n/context";
import type { InspectorContent } from "../ui/Inspector";
import { Button, Notice } from "../ui/surface";
import { Icon } from "../ui/icons";
import { PageBoard } from "../ui/PageBoard";
import { PageHeader } from "../ui/page";
import { saveBarSlotClass, SaveBarSlotContext, useSaveBarSlot } from "../ui/saveBarSlot";
import { workspaceColumnsLayout, workspaceDetailPane, workspaceHeaderLayout } from "../ui/workspaceLayout";
import { continueAfterDiscard } from "../routing/continueAfterDiscard";
import { useHeldDraft } from "../routing/useDraftAcrossLock";
import { useUnsavedDraftGuard } from "../routing/useUnsavedDraftGuard";
import type {
  BrowserLocation,
  LeaveRequest,
  NavigationBlocker,
  NavigateLocationOptions,
} from "../routing/useSectionRoute";
import { parseConnectionLocation } from "../routing/connectionRoute";
import type { GeneratedPrivateKeyHandoff } from "../keys/workflow";
import { ConnectionSummary } from "./ConnectionSummary";
import { ConnectionActionPanel, type ConnectionAction } from "./ConnectionActionPanel";
import { BackButton } from "../ui/BackButton";
import { PhoneBackButton } from "../ui/PhoneBackButton";
import { identityKey } from "./connectionBrowser";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { PanelState } from "../ui/PanelState";
import { useConnectionSelection } from "./useConnectionSelection";
import { useSelectedConnection } from "./useSelectedConnection";
import { useConnectionSave } from "./useConnectionSave";
import { createConnectionManagement } from "./connectionManagement";
import { createGroupOperations } from "./groupOperations";
import { folderNoticesOf } from "./groupFolderContents";
import { GroupFolders } from "./GroupFolders";
import { useConnectionAfterUndo } from "./useConnectionAfterUndo";
import { useConnectionListActions } from "./useConnectionListActions";
import { ConnectionListDialogs } from "./ConnectionListDialogs";
import { manageConnectionHandlers } from "./manageConnectionHandlers";
import { droppedMessage } from "./movedMessage";
import { groupAfterDrop } from "./dragdrop";
import { SelectionBar } from "./SelectionBar";
import { GroupEditor } from "./GroupEditor";
import { ConnectionGroupFacets } from "./ConnectionGroupFacets";
import { connectionListWidth, useConnectionColumns } from "./useConnectionColumns";
import { useConnectionDrag } from "./useConnectionDrag";
import { useConnectionRowColumns } from "./useConnectionRowColumns";
import { useFocusBackInList } from "./useFocusBackInList";
import { DeleteConnectionsBody } from "./DeleteConnectionsBody";

type ConnectionsPageProps = {
  onInspector: (content: InspectorContent) => void;
  creationDraft?: CreateConnectionDraft | null;
  onCreationDraftChange?: (draft: CreateConnectionDraft | null) => void;
  onNavigateForCreation?: (section: CreationPrerequisite) => void;
  location?: BrowserLocation;
  onNavigateLocation?: (url: string, options?: NavigateLocationOptions) => boolean | void;
  onNavigationBlockerChange?: (blocker: NavigationBlocker | null) => void;
  preferredKey?: GeneratedPrivateKeyHandoff | null;
  onPreferredKeyApplied?: () => void;
  onOpenSSHSession: (alias: string) => Promise<void>;
  // onOpenSSHSessions は、選んだ接続先やグループの接続先を、一覧の順にまとめて開く。
  onOpenSSHSessions: (aliases: readonly string[]) => Promise<void>;
  // sessionsLeft は、あといくつセッションを開けるか。エンジンが上限を言うまでは null。
  sessionsLeft: number | null;
  onOpenLocalShell: () => void;
  // onOverviewRead hands over each overview read here, so the searches outside this page know the connections it changed.
  onOverviewRead?: ((overview: Overview) => void) | undefined;
};

type DiscardIntent =
  | { kind: "create" }
  // グループの絞り込みや編集欄の切り替えなど、確かめたあとに続ける操作。
  | { kind: "proceed"; proceed: () => void }
  | { kind: "select"; host: HostEntry }
  | { kind: "leave"; request: LeaveRequest };

// ConnectionsPage は、接続の一覧と選んだ接続のエディタを並べ、未保存の下書きを捨てる前に確かめる。
// URLと選択の同期、保存済みの内容の読み込み、保存、管理の操作は、それぞれのhookが持つ。
export function ConnectionsPage({
  onInspector,
  creationDraft = null,
  onCreationDraftChange,
  onNavigateForCreation,
  location = { pathname: "/connections", search: "" },
  onNavigateLocation,
  onNavigationBlockerChange,
  preferredKey = null,
  onPreferredKeyApplied,
  onOpenSSHSession,
  onOpenSSHSessions,
  sessionsLeft,
  onOpenLocalShell,
  onOverviewRead,
}: ConnectionsPageProps) {
  const { config: configApi } = useEngineApis();
  const t = useTranslate();
  const showToast = useToast();
  const tellDeleted = useTellDeleted();
  const retry = usePendingResult();
  const { phone, narrow, attach: columnsRef } = useConnectionColumns();
  const saveBar = useSaveBarSlot();
  const [overview, setOverview] = useState<Overview | null>(null);
  useEffect(() => {
    if (overview !== null) onOverviewRead?.(overview);
  }, [overview, onOverviewRead]);
  const [listWidth, setListWidth] = useColumnWidth(connectionListWidth);
  const [discardIntent, setDiscardIntent] = useState<DiscardIntent | null>(null);
  // 見出しの「…」の［削除…］で、開いている接続先を消してよいかを確かめている間。
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const draftDiscardRef = useRef<(() => void) | null>(null);
  const feedback = useSaveFeedback();
  const {
    editorDirty, setEditorDirty,
    preview, setPreview,
    problem, setProblem,
    localError, setLocalError,
  } = feedback;
  const dismissProblem = () => setProblem(null);
  const editorDirtyRef = useRef(editorDirty);
  editorDirtyRef.current = editorDirty;
  // グループの編集欄に保存していない変更があるか。
  const [groupDraftDirty, setGroupDraftDirty] = useState(false);
  const groupDraftDirtyRef = useRef(groupDraftDirty);
  groupDraftDirtyRef.current = groupDraftDirty;
  // 右の欄で作りかけの新しい接続に、何か入れてあるか。
  const [creationDirty, setCreationDirty] = useState(false);
  const creationDirtyRef = useRef(creationDirty);
  creationDirtyRef.current = creationDirty;
  // 追加を始めたときに一覧を絞り込んでいたグループ。絞り込んでいなければ空で、どのグループにも入れない。
  const [creationGroup, setCreationGroup] = useState("");
  // heldCreation は、Vault をロックしたときに作りかけだった新しい接続である。ほかの画面から戻った下書きと同じ所に置き、
  // 閉じるときも同じように捨てる。
  const heldCreation = useHeldDraft<CreateConnectionDraft>(creationDraftName);
  const {
    launching, setLaunching,
    managing, setManaging,
  } = useOverlays();
  useEffect(() => {
    if (heldCreation !== null) onCreationDraftChange?.(heldCreation);
  }, [heldCreation, onCreationDraftChange]);

  const {
    selection,
    openForm,
    invalidLocation,
    activePanel,
    activeAdvanced,
    isCurrentSelection,
    navigateTarget,
    navigateForm,
    clearTarget,
    dismissInvalidLocation,
    followCommittedIdentity,
    leaveCommittedIdentityUnknown,
    clearSelection,
    selectHost,
  } = useConnectionSelection({
    location,
    onNavigateLocation,
    // selected はすぐ下で作る。この2つは描画のあと（effect と操作）でしか呼ばれないので参照できる。
    onSelectionMoved: () => {
      selected.reset();
      setEditorDirty(false);
      setPreview(null);
      setProblem(null);
      setLocalError("");
      setManaging(null);
      // 開いたままブラウザの「戻る」で移ると、次に開いた接続先の削除を尋ねる確認になる。
      setConfirmingDelete(false);
    },
    onIdentityFollowed: () => {
      selected.forget();
      // 識別子が変わるのは下書きを書き込んだあとなので、移る前に、破棄してよいかを尋ねない。
      editorDirtyRef.current = false;
      setEditorDirty(false);
    },
  });
  const creating = openForm?.kind === "newConnection";
  const selected = useSelectedConnection({
    selection,
    overview,
    isCurrentSelection,
    onOverviewLoaded: setOverview,
    followCommittedIdentity,
    leaveCommittedIdentityUnknown,
    setProblem,
    setLocalError,
  });
  const { detail, savedState, missingSelection, refreshState, savedRevision, refreshCommittedConnection } = selected;

  const reload = useCallback(async (): Promise<Overview | null> => {
    try {
      const loaded = await configApi.overview();
      setOverview(loaded);
      return loaded;
    } catch (error) {
      setProblem(toProblem(error));
      return null;
    }
  }, [configApi, setProblem]);

  const save = useConnectionSave({
    selection,
    selected,
    feedback,
    reload,
    followCommittedIdentity,
  });
  useConnectionAfterUndo({
    selection,
    loaded: detail !== null,
    editorDirty,
    refreshState,
    reload,
    refreshCommittedConnection,
    followCommittedIdentity,
  });
  const movesDisabled = editorDirty || refreshState !== "idle";
  async function rereadOpened() {
    if (selection !== null) await selected.reloadAfterSave(selection);
  }
  const management = createConnectionManagement({
    config: configApi,
    overview,
    selection,
    detail,
    movesDisabled,
    feedback,
    submit: save.submit,
    reload,
    rereadOpened,
    followCommittedIdentity,
    leaveCommittedIdentityUnknown,
    clearSelection,
    clearTarget,
  });

  const groups = createGroupOperations({ config: configApi, overview, feedback, reload, rereadOpened });
  const editorBesideList = !phone && !narrow;
  const listActions = useConnectionListActions({
    overview,
    editorBesideList,
    groupDraftDirty,
    connectionReplacesList: narrow && (selection !== null || creating),
    onReturnToList: () => void clearTarget({ stepBack: true }),
    selection,
    editingGroup: openForm?.kind === "group" ? openForm.name : null,
    movesDisabled,
    clearTarget: () => void clearTarget(),
    onEditGroup: (name, options) => openGroupForm(name, options),
    onCloseGroupEditor: () => closeGroupForm(),
    confirmBeforeLeaving,
    onOpenSSHSession,
    onOpenSSHSessions,
    sessionsLeft,
    moveConnections: management.moveConnections,
    deleteConnections: management.deleteConnections,
    duplicateConnection: management.duplicateConnection,
    reorderGroups: groups.reorderGroups,
    setGroupHidden: groups.setGroupHidden,
  });
  const { checked, checkedHosts, clearChecked, selectionMode, groupEditorName } = listActions;
  const drag = useConnectionDrag({
    movesDisabled,
    groupNames: overview?.groups.map((group) => group.name) ?? [],
    onDrop: (payload, target) => {
      void management.dropOnTree(payload, target).then((saved) => {
        if (!saved) return;
        if (payload.kind === "connections") clearChecked();
        // 絞り込みを移った先へ追わせないと、一覧が空になり、もう無い名前のグループの編集欄が出る。
        if (payload.kind === "group") listActions.followGroupRename(payload.name, groupAfterDrop(payload.name, target));
        // 落とした行は絞り込みの外へ出て見えなくなることがあるので、動いたことを知らせる。
        showToast(droppedMessage(t, { payload, target }), { tone: "success" });
      });
    },
  });
  const detailOpen = selection !== null || creating || ((phone || narrow) && listActions.editingGroup !== null);
  // phoneList は、スマホの組み方で一覧だけが出ているかである。右側の枠とグループの列は隠れているので、そこに出す注意と、
  // 保存を断られた理由は、一覧の上に出す。右側には出さない（同じ部品を2つ置くと、欄の id が重なる）。
  const phoneList = phone && !detailOpen;
  // oneColumn は、一覧と右側の、開いているほうだけを出すかである。狭い PC の画面でも、何も開いていないあいだに右側が
  // 知らせること（下の paneHasNews）は、一覧の横に出す。
  const oneColumn = phone || (narrow && detailOpen);
  const listFocusRef = useFocusBackInList(narrow && detailOpen);
  // 一覧の横で打ちかけのグループは、横に出せない幅になったら、［編集］で開いたのと同じ形にする。下書きがあるあいだだけ
  // 残すのでは、保存済みの値まで打ち戻した時点で、編集が閉じる。
  const draftToOpenAlone = !editorBesideList && groupDraftDirty && listActions.editingGroup === null ? groupEditorName : null;
  useEffect(() => {
    if (draftToOpenAlone !== null) navigateForm({ kind: "group", name: draftToOpenAlone });
    // 移るための関数は描画のたびに作り直される。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [draftToOpenAlone]);
  // 宣言だけあって metadata に設定が無いグループは、名前だけの設定から編集を始める。
  const editedGroup = groupEditorName === null
    ? null
    : (overview?.metadata.groups ?? []).find((group) => group.name === groupEditorName) ?? { name: groupEditorName };
  const editedGroupView = overview?.groups.find((group) => group.name === groupEditorName);

  // 右側に出す設定全体の注意。接続先を開いているときは、その接続先に関わるものだけにする。
  // alias を持つ注意（重複など）は alias で、持たない注意はファイルで見分ける。同じファイルにある
  // ほかの接続先の注意まで出さないため。ほかの接続先の注意は、一覧のその行の印で分かる。
  const folderNotices = folderNoticesOf(overview?.notices ?? []);
  const paneNotices = configurationNoticesOf(overview?.notices ?? []).filter((notice) => {
    if (selection === null) return true;
    if (notice.detail !== undefined && notice.detail !== "") return notice.detail === selection.alias;
    return notice.path === selection.path;
  });
  // 何も開いていなくても、右側が知らせることがある（設定の注意、行き先を失った設定、保存の失敗、作った鍵の割り当て）。
  const paneHasNews = paneNotices.length > 0 || problem !== null || localError !== "" || preferredKey !== null
    || (overview?.metadata.hosts ?? []).some((entry) => entry.orphan === true);
  // 広い画面で何も開いておらず右側に知らせることも無いあいだは、一覧に全幅を渡し、行を名前・宛先・グループ・
  // 最終接続の列にする。右側が「接続先を選択」だけで大きく空くのを避ける。
  const listAlone = overview !== null && !phone && !detailOpen && editedGroup === null && !paneHasNews;
  // 狭い PC の画面では、一覧が全幅でも列に分けると、宛先が途中で切れる。
  const rowColumns = useConnectionRowColumns(listAlone && !narrow);

  // 選んだ接続先への操作の帯。広い画面では一覧の上、スマホでは一覧の下に置く。
  function selectionBar(placement: "top" | "bottom") {
    return (
      <SelectionBar
        count={checked.keys.size}
        placement={placement}
        onConnect={listActions.connectChecked}
        connectProblem={listActions.connectCheckedProblem}
        onMove={() => listActions.chooseMoveTarget(checkedHosts)}
        onDelete={() => listActions.confirmDeleting(checkedHosts)}
        onClear={clearChecked}
      />
    );
  }

  // connectionDraft が true の操作は、右の欄を別のものに替える。作りかけの新しい接続もそのとき閉じる。
  function confirmBeforeLeaving(proceed: () => void, { connectionDraft }: { connectionDraft: boolean }) {
    const continueTo = connectionDraft ? () => {
      forgetCreationDraft();
      if (creating) clearTarget({ replace: true });
      proceed();
    } : proceed;
    if (groupDraftDirtyRef.current || (connectionDraft && (editorDirtyRef.current || creationDirtyRef.current))) {
      setDiscardIntent({ kind: "proceed", proceed: continueTo });
      return;
    }
    continueTo();
  }

  function forgetCreationDraft() {
    creationDirtyRef.current = false;
    setCreationDirty(false);
    onCreationDraftChange?.(null);
  }

  function leaveCreation() {
    forgetCreationDraft();
    clearTarget({ stepBack: true });
  }

  // 新しい接続は右の欄で開く。開いていた接続とグループの欄は閉じ、一覧の選択も外す。
  // 一覧をグループで絞り込んでいれば、新しい接続先はそのグループから始める。
  function startCreation() {
    onCreationDraftChange?.(null);
    const scope = listActions.scope;
    setCreationGroup(scope.kind === "group" && (overview?.groups ?? []).some((group) => group.name === scope.name) ? scope.name : "");
    navigateForm({ kind: "newConnection" });
  }

  // openGroupForm と closeGroupForm は、下書きを捨ててよいと確かめたあとか、グループの名前を変えたり消したりして
  // 下書きの元が無くなったあとに呼ぶ。もう一度尋ねないように、先に下書きの印を消す。
  function openGroupForm(name: string, options?: NavigateLocationOptions) {
    forgetGroupDraft();
    navigateForm({ kind: "group", name }, options);
  }

  function closeGroupForm() {
    forgetGroupDraft();
    clearTarget({ stepBack: true });
  }

  function forgetGroupDraft() {
    groupDraftDirtyRef.current = false;
    setGroupDraftDirty(false);
  }

  function beginCreation() {
    if (creating) return;
    if (editorDirty || groupDraftDirty) {
      setDiscardIntent({ kind: "create" });
      return;
    }
    startCreation();
  }

  // returnToList は、開いている接続先・グループ・作りかけの接続先を閉じて、一覧へ戻る。
  function returnToList() {
    if (creating) cancelCreation();
    else confirmBeforeLeaving(() => clearTarget({ stepBack: true }), { connectionDraft: false });
  }

  function cancelCreation() {
    if (creationDirtyRef.current) {
      setDiscardIntent({ kind: "proceed", proceed: leaveCreation });
      return;
    }
    leaveCreation();
  }

  function confirmDiscard() {
    const intent = discardIntent;
    if (intent === null) return;
    setDiscardIntent(null);
    editorDirtyRef.current = false;
    setEditorDirty(false);
    groupDraftDirtyRef.current = false;
    setGroupDraftDirty(false);
    creationDirtyRef.current = false;
    setCreationDirty(false);
    // 捨てた下書きを、この画面を開き直したときに戻さない。
    onCreationDraftChange?.(null);
    draftDiscardRef.current?.();
    if (intent.kind === "proceed") {
      intent.proceed();
      return;
    }
    if (intent.kind === "create") {
      startCreation();
      return;
    }
    if (intent.kind === "select") {
      openHost(intent.host);
      return;
    }
    continueAfterDiscard(intent.request, onNavigateLocation);
  }

  // 下書きは持ち越すので、画面を離れる前の確認は出さない。
  function leaveForCreationPrerequisite(section: CreationPrerequisite, draft: CreateConnectionDraft) {
    creationDirtyRef.current = false;
    setCreationDirty(false);
    creationShown.current = false;
    onCreationDraftChange?.(draft);
    onNavigateForCreation?.(section);
  }

  // 持ち越した下書きがあるままこの画面へ戻ってきたら、新しい接続の欄で続きを開く。欄を開いたあとに閉じたとき
  // （「戻る」で閉じたときも）は、その下書きはもう要らない。
  const creationShown = useRef(false);
  useEffect(() => {
    if (creating) {
      creationShown.current = true;
      return;
    }
    if (creationDraft === null) return;
    if (creationShown.current) onCreationDraftChange?.(null);
    else navigateForm({ kind: "newConnection" }, { replace: true });
    // 開く・閉じる・下書きが渡されるときだけ決め直す。移るための関数は描画のたびに作り直される。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [creating, creationDraft]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 同じ接続やグループへの移動（保存後の URL の置き換えなど）は、下書きを捨てないので通す。
  const leaveEditorBlocker = useCallback<NavigationBlocker>((next) => {
    if (!editorDirtyRef.current && !groupDraftDirtyRef.current && !creationDirtyRef.current) return true;
    const parsed = parseConnectionLocation(next);
    if (creating && parsed.kind === "valid" && parsed.form?.kind === "newConnection") return true;
    if (groupEditorName !== null && parsed.kind === "valid" && parsed.form?.kind === "group" && parsed.form.name === groupEditorName) return true;
    if (parsed.kind === "valid" && selection !== null) {
      const target = parsed.target;
      if (target !== null && target.path === selection.path && target.alias === selection.alias) {
        return true;
      }
    }
    setDiscardIntent({ kind: "leave", request: next });
    return false;
  }, [creating, groupEditorName, selection]);
  // 接続の編集と作成は、欄が自分で下書きを残す。グループの編集は残さない。
  useUnsavedDraftGuard({ dirty: editorDirty || groupDraftDirty || creationDirty, heldOnLock: !groupDraftDirty, blocker: leaveEditorBlocker, onNavigationBlockerChange });

  useEffect(() => {
    onInspector(null);
    return () => onInspector(null);
  }, [onInspector]);

  // openHost は、開いている欄に代えて接続先を開く。欄は履歴に残さないので、「戻る」で空の欄は開かない。
  function openHost(host: HostEntry) {
    forgetCreationDraft();
    selectHost(host, openForm === null ? undefined : { replace: true });
  }

  function onSelect(host: HostEntry) {
    if ((editorDirty && !isCurrentSelection(host.identity)) || groupDraftDirty || creationDirty) {
      setDiscardIntent({ kind: "select", host });
      return;
    }
    openHost(host);
  }

  async function onConnectionCreated(result: CreateConnectionResponse) {
    forgetCreationDraft();
    setPreview(result.preview);
    setProblem(null);
    setLocalError("");
    setManaging(null);
    followCommittedIdentity(result.identity, "Basic", "Settings");
    await reload();
  }

  // connectionHeaderActions は、開いている接続先の見出しの「…」に並べる操作である。入力が要る操作は見出しの下に
  // 欄を開き、複製はすぐ行い、削除だけ確かめる。
  function connectionHeaderActions(opened: HostDetail): ActionMenuItem[] {
    const blocked = editorDirty || refreshState !== "idle";
    const handlers = manageConnectionHandlers({ saves: management, alias: opened.form.entry.identity.alias, t, showToast, tellDeleted });
    const open = (action: ConnectionAction) => ({ onSelect: () => setManaging(action), disabled: blocked });
    return [
      { label: t("tree.rename"), ...open("rename") },
      { label: t("tree.moveToGroup"), ...open("group") },
      { label: t("tree.duplicate"), onSelect: () => void handlers.onDuplicate(), disabled: blocked },
      { label: t("host.comment"), ...open("comment") },
      { label: t("conn.move"), ...open("file") },
      { label: t("conn.editAsText"), onSelect: () => { if (selection !== null) navigateTarget({ ...selection, panel: "Advanced", advanced: "Raw" }); } },
      { label: t("tree.deleteEllipsis"), tone: "danger", onSelect: () => setConfirmingDelete(true), disabled: blocked },
    ];
  }

  async function connectHost() {
    if (selection === null || launching || editorDirty || refreshState !== "idle") return;
    setLaunching(true);
    setLocalError("");
    await onOpenSSHSession(selection.alias);
    setLaunching(false);
  }

  const newConnectionButton = (enabled: boolean) => (
    <Button kind="primary" className="inline-flex shrink-0 items-center gap-1.5" disabled={!enabled} onClick={beginCreation}>
      <Icon name="plus" className="size-4" />
      {t("conn.new")}
    </Button>
  );

  if (overview === null) {
    // 読み込むあいだも、見出しと一覧・右側の枠は出しておく。読み込みが終わったときに画面が組み変わって見えないように。
    // 板の横のグループの列は、グループを読み終えてから出る。
    return (
      <PageBoard fill labelledBy="connections-heading">
        <PageHeader title={t("conn.heading")} headingId="connections-heading" actions={newConnectionButton(false)} className={workspaceHeaderLayout} />
        <div style={{ "--list-width": `${listWidth}px` } as CSSProperties} className={workspaceColumnsLayout(phone)}>
          <div className={`flex min-h-0 flex-col ${phone ? "" : "border-r border-line"}`}>
            {problem === null ? (
              <PanelState tone="loading" title={t("conn.loading")} />
            ) : (
              <PanelState
                tone="failed"
                title={problem.message}
                {...(problem.detail === undefined ? {} : { detail: problem.detail })}
                action={<Button busy={retry.pending} busyLabel={t("busy.loading")} onClick={() => retry.watch(reload())}>{t("shell.bootstrapRetry")}</Button>}
              />
            )}
          </div>
          {phone ? null : <div className="hidden md:block" />}
        </div>
      </PageBoard>
    );
  }

  const nothingToList = hasNothingToList(overview);
  const savedAliases = overview.hosts.map((host) => host.identity.alias).filter((alias) => alias !== "");
  const declareGroup = (name: string) => void groups.createGroup(name);
  const configurationNotices = (
    <>
      <NoticeList collapsible notices={paneNotices} />
      <OrphanPanel
        collapsible={phone}
        metadata={overview.metadata}
        hosts={overview.hosts}
        draftOpen={editorDirty}
        onSave={(base, next) => void save.submit(hostMetadataEditRequest(base, next))}
      />
    </>
  );
  const problemNotice = problem === null ? null : <Notice tone="danger" onDismiss={dismissProblem}>{saveProblemMessage(problem, t)}</Notice>;

  return (
    <>
    <PageBoard
      fill
      labelledBy="connections-heading"
      aside={nothingToList ? null : (
        <ConnectionGroupFacets
          overview={overview}
          scope={listActions.scope}
          onScopeChange={listActions.changeScope}
          drag={drag}
          groupActions={(name) => listActions.groupActionItems(name)}
          onCreateGroup={() => listActions.openCreateGroup("")}
          folderNotices={folderNotices}
          onDeclareGroup={declareGroup}
        />
      )}
    >
      {/* 編集画面が一覧の代わりに出ているあいだは、［接続先を追加］の段を編集画面の上に残さない（スマホでは、未保存の
          印を覆う）。見出しの名前だけを、スクリーンリーダーのために残す。 */}
      {oneColumn && detailOpen ? <h2 id="connections-heading" className="sr-only">{t("conn.heading")}</h2> : (
        <PageHeader
          title={t("conn.heading")}
          headingId="connections-heading"
          actions={newConnectionButton(true)}
          className={workspaceHeaderLayout}
        />
      )}
      {/* 長い注意を開いた下の操作を断られたときも見えるよう、一覧と一緒にスクロールさせない。 */}
      {phoneList && problemNotice !== null ? <div className="shrink-0 p-3.5">{problemNotice}</div> : null}
      <div ref={columnsRef} style={{ "--list-width": `${listWidth}px` } as CSSProperties} className={workspaceColumnsLayout(oneColumn, { listAlone })}>
        <ConnectionListPane
          compact={phone}
          oneColumn={oneColumn}
          listAlone={listAlone}
          resizeHandle={oneColumn || listAlone ? null : (
            <ColumnResizeHandle
              label={t("conn.resizeList")}
              width={listWidth}
              minimum={connectionListWidth.minimum}
              maximum={connectionListWidth.maximum}
              onWidthChange={setListWidth}
            />
          )}
          overview={overview}
          selection={selection}
          invalidLocation={invalidLocation}
          onDismissInvalidLocation={dismissInvalidLocation}
          onSelect={onSelect}
          drag={drag}
          detailOpen={detailOpen}
          notices={!phoneList ? null : (
            <>
              <GroupFolderNotices notices={folderNotices} declareDisabled={movesDisabled} onDeclare={declareGroup} />
              {configurationNotices}
            </>
          )}
          startTiles={!nothingToList || detailOpen || invalidLocation ? null : (
            <ConnectionStartTiles
              onAddConnection={beginCreation}
              onOpenConfig={() => onNavigateLocation?.(sectionPath("Config"))}
              onOpenSync={() => onNavigateLocation?.(sectionPath("Sync"))}
              onOpenLocalShell={onOpenLocalShell}
            />
          )}
          treeOptions={{
            scope: listActions.scope,
            onScopeChange: listActions.changeScope,
            sortOrder: listActions.sortOrder,
            onSortOrderChange: listActions.setSortOrder,
            checked,
            onCheckedChange: listActions.setChecked,
            multiSelectDisabled: editorDirty,
            selectionMode,
            onSelectionModeChange: listActions.setSelectionMode,
            groupActions: (name) => listActions.groupActionItems(name),
            connectionActions: listActions.connectionActionItems,
            onCreateGroup: () => listActions.openCreateGroup(""),
            ...(phone ? {} : { folderNotices, onDeclareGroup: declareGroup }),
            topBar: !phone && checked.keys.size >= 2 ? selectionBar("top") : null,
            bottomBar: phone && selectionMode ? selectionBar("bottom") : null,
            focusRef: listFocusRef,
            rowColumns,
          }}
        />
        <div className={`gap-4 ${listAlone ? "hidden" : workspaceDetailPane(oneColumn, detailOpen)}`}>
        <SaveBarSlotContext.Provider value={saveBar.slot}>
        {!oneColumn || !detailOpen ? null
          : phone ? <PhoneBackButton label={t("conn.backToList")} onBack={returnToList} />
            : <BackButton label={t("conn.backToList")} onBack={returnToList} />}

        {creating ? null : (
          <>
            {phoneList ? null : configurationNotices}
            {/* 読み直しの失敗は、［読み直す］が通るまで接続と編集が止まっている理由なので、消せない。 */}
            {localError === "" ? null : (
              <Notice tone="danger" onDismiss={refreshState === "failed" ? undefined : () => setLocalError("")}>{localError}</Notice>
            )}
          </>
        )}
        {creating ? (
          <CreateConnectionPane
            groups={overview.groups}
            aliases={savedAliases}
            vpnProfiles={overview.metadata.vpnProfiles ?? []}
            initialDraft={creationDraft ?? undefined}
            startingGroup={creationGroup}
            onOpenPrerequisite={leaveForCreationPrerequisite}
            onCreateGroup={groups.createGroup}
            onDirtyChange={setCreationDirty}
            onCancel={leaveCreation}
            onCreated={(result) => void onConnectionCreated(result)}
          />
        ) : editedGroup !== null && selection === null ? (
          <>
            {problemNotice}
            {/* 保存して読み直した設定で下書きを作り直すため、key に保存済みの設定を含める。 */}
            <GroupEditor
              key={`group:${JSON.stringify(editedGroup)}`}
              group={editedGroup}
              memberCount={listActions.groupListings.find((group) => group.name === editedGroup.name)?.count ?? 0}
              actions={listActions.groupActionItems(editedGroup.name, { inEditor: true })}
              folders={editedGroupView === undefined ? null : <GroupFolders group={editedGroupView} hosts={overview.hosts} />}
              savedAliases={savedAliases}
              onSave={groups.saveGroup}
              onDirtyChange={setGroupDraftDirty}
            />
          </>
        ) : detail === null && missingSelection && selection !== null ? (
          <MissingConnection onBackToList={() => clearTarget({ replace: true })} />
        ) : (detail === null || savedState === null) && selection !== null ? (
          // 一覧では選ばれているので、読み終えるまで「接続を選択」を出さずに読み込み中と出す。
          <PanelState tone="loading" title={t("conn.loadingConnection", { alias: selection.alias })} />
        ) : detail === null || savedState === null ? (
          <>
            {/* 接続を開いていないと、保存の結果を出す HostDetailPanel が無い。接続先が存在しない
                設定の関連付け直しや破棄を断られたときは、その理由をここに出す。 */}
            {phoneList ? null : problemNotice}
            <NoConnectionSelected preferredKey={preferredKey} onBeginCreation={beginCreation} />
          </>
        ) : (
          <>
            <ConnectionSummary
              state={savedState}
              dirty={editorDirty}
              refreshState={refreshState}
              onConnect={() => void connectHost()}
              connecting={launching}
              actions={connectionHeaderActions(detail)}
            />
            {/* 読み直しに失敗したときだけ現れるボタンなので、現れたときにフォーカスを移す。
                タブの下にある保存のバーで保存すると、失敗の文とこのボタンは画面の外にあるので、
                フォーカスでここまでスクロールして失敗に気づけるようにする。成功したときは現れない。 */}
            {refreshState === "failed" ? (
              <Button autoFocus className="self-start" onClick={() => void refreshCommittedConnection()}>
                {t("conn.reloadConnection")}
              </Button>
            ) : null}
            {/* 別の接続を開いたら管理の欄と編集欄を作り直す。前の接続の下書きのまま1回描画されることがなく、
                各タブのeffectは、同じ接続で版が変わったときだけを扱えばよい。
                2つは同じfragmentの兄弟なので、keyの頭に欄の名前を付けて重ならないようにする。
                同じkeyにすると、Reactが描き直すたびに古い管理の欄を消さずに新しい欄を足す。 */}
            {managing === null ? null : (
              <ConnectionActionPanel
                key={`manage:${managing}:${identityKey(detail.form.entry.identity)}`}
                action={managing}
                detail={detail}
                groups={overview.groups}
                files={overview.files}
                disabled={editorDirty || refreshState !== "idle"}
                {...manageConnectionHandlers({ saves: management, alias: detail.form.entry.identity.alias, t, showToast, tellDeleted })}
                onClose={() => setManaging(null)}
              />
            )}
            <HostDetailPanel
              key={`detail:${identityKey(detail.form.entry.identity)}`}
              detail={detail}
              savedState={savedState}
              preview={preview}
              problem={problem}
              onDismissProblem={dismissProblem}
              onFieldEdits={save.onFieldEdits}
              onBlockRaw={save.onBlockRaw}
              onBasicSave={save.onBasicSave}
              onMetadataSave={save.onMetadataSave}
              panel={activePanel}
              advanced={activeAdvanced}
              onLocationChange={(panel, advanced) => {
                if (selection !== null) navigateTarget({ ...selection, panel, advanced });
              }}
              preferredKey={preferredKey}
              onPreferredKeyApplied={onPreferredKeyApplied}
              onDirtyChange={setEditorDirty}
              onDiscardReady={(discard) => {
                draftDiscardRef.current = discard;
              }}
              savedRevision={savedRevision}
              vpnProfiles={overview.metadata.vpnProfiles ?? []}
              savedAliases={savedAliases}
              groupJump={groupDefaultValue(overview.groups, detail.form.entry.group ?? "", "ProxyJump")}
              disabled={refreshState !== "idle"}
            />
          </>
        )}
        <div ref={saveBar.slotRef} className={saveBarSlotClass} />
        </SaveBarSlotContext.Provider>
        </div>
      </div>
    </PageBoard>
    <ConnectionListDialogs
      actions={listActions}
      hosts={overview.hosts}
      createGroup={groups.createGroup}
      renameGroup={management.renameGroup}
      deleteGroup={management.deleteGroup}
      renameConnection={management.renameConnection}
      failure={problem === null ? "" : saveProblemMessage(problem, t)}
    />
    {confirmingDelete && detail !== null ? (
      <ConfirmDialog
        id="delete-connection-heading"
        heading={t("conn.deleteHeading", { alias: detail.form.entry.identity.alias })}
        body={<DeleteConnectionsBody body={t("conn.deleteBody")} deleting={[detail.form.entry.identity.alias]} hosts={overview.hosts} />}
        confirmLabel={t("conn.confirmDelete")}
        busyLabel={null}
        cancelLabel={t("conn.deleteCancel")}
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => {
          // 先に閉じてから消す。断られた理由は背面の画面に出るので、閉じておかないと隠れる。
          setConfirmingDelete(false);
          void manageConnectionHandlers({ saves: management, alias: detail.form.entry.identity.alias, t, showToast, tellDeleted }).onDelete();
        }}
      />
    ) : null}
    {discardIntent === null ? null : (
      <ConfirmDialog
        id="connection-discard-heading"
        heading={t("conn.discardChanges")}
        body={<p className="text-sm text-ink-muted">{t(groupDraftDirty ? "groupEditor.discardPrompt" : creationDirty ? "conn.discardCreationPrompt" : "conn.discardPrompt")}</p>}
        confirmLabel={t("conn.discardChanges")}
        busyLabel={null}
        cancelLabel={t("conn.keepEditing")}
        onConfirm={confirmDiscard}
        onCancel={() => setDiscardIntent(null)}
      />
    )}
    </>
  );
}
