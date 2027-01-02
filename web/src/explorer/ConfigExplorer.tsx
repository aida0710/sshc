import { useEngineApis } from "../shell/engineApis";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toProblem } from "../api/guards";
import { Button } from "../ui/surface";
import { useTranslate } from "../i18n/context";
import type { Problem } from "../api/client";
import { type FileContents, type Overview, type SavePreview } from "../api/config";
import { SavePreviewPanel } from "../connections/SavePreview";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import type { ActionMenuItem } from "../ui/ActionMenu";
import { EmptyState } from "../ui/EmptyState";
import { Icon } from "../ui/icons";
import { PageBoard } from "../ui/PageBoard";
import { PageHeader } from "../ui/page";
import { PanelState } from "../ui/PanelState";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { useToast } from "../ui/useToast";
import { usePendingAction } from "../ui/usePendingAction";
import {
  fixedListWidthStyle,
  workspaceColumnsLayout,
  workspaceDetailPane,
  workspaceHeaderLayout,
  workspaceListPane,
} from "../ui/workspaceLayout";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { DiscardDraftDialog } from "../ui/DiscardDraftDialog";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import { saveBarSlotClass, SaveBarSlotContext, useSaveBarSlot } from "../ui/saveBarSlot";
import type { BrowserLocation, NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import { useDraftHeldOnLock, useHeldDraft } from "../routing/useDraftAcrossLock";
import { useDraftDiscardConfirmation } from "../routing/useDraftDiscardConfirmation";
import { useStayingCheck } from "../routing/useStayingCheck";
import { configFileLocation, parseConfigFileLocation } from "../routing/configFileRoute";
import { sectionPath } from "../routing/sectionRoute";
import { isAddableToInclude } from "./addableToInclude";
import { ConfigFileList } from "./ConfigFileList";
import { reapplyEdit } from "./reapplyEdit";
import { sshDirectoryPath } from "./sshDirectoryPath";
import { ConfigDiagnostics } from "./ConfigDiagnostics";
import { CodeField } from "../editor/CodeField";
import { diagnosticMarkersOf } from "./diagnosticMarkers";
import { ConfigFileHead } from "./ConfigFileHead";
import { ConfigPathForm, type ConfigPathTask } from "./ConfigPathForm";
import { pathTaskProblem } from "./pathTaskProblem";
import { UnincludedFileList } from "./UnincludedFileList";
import { undoableDeletionOf } from "../undo/undoableDeletion";
import { useDeletionUndone } from "../undo/useDeletionUndone";
import { useTellDeleted } from "../undo/useTellDeleted";

// request numbers each handoff, so the handoff that was taken is the one cleared.
export type FileTarget = { path: string; line: number; request: number };

// ConfigOperation は、SSH Config の画面が走らせるプレビューと書き込みである。一度に一つだけ
// 走らせ、押したボタンだけに回転の印を出し、ほかの操作のボタンは終わるまで止める。
type ConfigOperation = "preview" | "save" | "delete" | "previewIncludeAdd" | ConfigPathTask;

// includeAddOperation は、Include に追加する保存のプレビューに、sshc エンジンが付ける操作の名前（operation）である。
const includeAddOperation = "config.include_add";

// FileMenuTask は、開いたファイルの「…」メニューから始める、パスを入れる操作である。
type FileMenuTask = Exclude<ConfigPathTask, "createFile">;

type ConfigExplorerProps = {
  location: BrowserLocation;
  target?: FileTarget | null;
  onTargetHandled?: (request: number) => void;
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation: (url: string, options?: NavigateLocationOptions) => void;
};

// FileDraft は、開いているファイルと、保存していないその文である。
type FileDraft = { file: FileContents; draft: string };
const fileDraftName = "config-file";

export function ConfigExplorer({ location, target = null, onTargetHandled = () => undefined, onNavigationBlockerChange, onNavigateLocation }: ConfigExplorerProps) {
  const { config: configApi } = useEngineApis();
  const t = useTranslate();
  const compact = useMediaQuery(mobileViewportQuery);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [unincludedFiles, setUnincludedFiles] = useState<string[]>([]);
  const held = useHeldDraft<FileDraft>(fileDraftName);
  const [file, setFile] = useState<FileContents | null>(held?.file ?? null);
  const [draft, setDraft] = useState(held?.draft ?? "");
  // undoneOverDraft は、削除の取り消しで戻った内容が編集中の行と重なり、編集を当て直せなかったか。
  const [undoneOverDraft, setUndoneOverDraft] = useState(false);
  const [preview, setPreview] = useState<SavePreview | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // refusedOperation は、最後に断られた操作である。同じ code でも、操作によって出す文が違う。
  const [refusedOperation, setRefusedOperation] = useState<ConfigOperation | null>(null);
  const [fileMenuTask, setFileMenuTask] = useState<FileMenuTask | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [pathProblem, setPathProblem] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [jump, setJump] = useState("");
  // 開くファイルと、ファイルを作る欄は、URL が決める。スマホでは一覧の代わりに出るので、「戻る」で一覧に戻れるように
  // 履歴に積む。PCでは一覧と並べる。
  const locationTarget = useMemo(() => parseConfigFileLocation(location), [location]);
  const locationPath = locationTarget.kind === "file" ? locationTarget.path : null;
  const creatingFile = locationTarget.kind === "createFile";
  const showingDetail = locationTarget.kind !== "list";
  const pathTask: ConfigPathTask | null = creatingFile ? "createFile" : fileMenuTask;
  const [opening, setOpening] = useState(false);
  const pending = usePendingAction<ConfigOperation>();
  const busy = pending.running !== null;
  const busyWith = (operation: ConfigOperation) => pending.running === operation;
  const showToast = useToast();
  const tellDeleted = useTellDeleted();
  const diagnosticMarkers = useMemo(
    () => (overview === null || file === null ? [] : diagnosticMarkersOf(t, overview.diagnostics, file.file.path)),
    [file, overview, t],
  );
  // selectedLine is the line handed over to show in the editor; its request tells one handover from the next.
  const [selectedLine, setSelectedLine] = useState<{ line: number; request: number } | null>(null);
  // The handed line is kept here once the handoff is cleared, until the file
  // it names has opened and the line is selected.
  const [pendingJump, setPendingJump] = useState<FileTarget | null>(null);
  const handledTarget = useRef<number | null>(null);
  const openGeneration = useRequestGeneration();
  const watchStaying = useStayingCheck(location);
  // requestedPath は、最後に開くよう求めたファイル。読み込みの途中に、同じファイルをもう一度開かないために持つ。
  const requestedPath = useRef<string | null>(held?.file.file.path ?? null);
  // heldPath は、ロックの前から残した下書きのファイル。ロックのあいだに URL が替わっていても開いたままにし、URL をそれに
  // 合わせる。
  const heldPath = useRef(requestedPath.current);
  const entryPath = overview?.entry.path ?? null;

  const reload = useCallback(async () => {
    try {
      // 2つの節がずれて出ないよう、そろってから出す。Includeされていないファイルは、この操作より古いリモートセッションの
      // sshc エンジンでは読めない。読めなければその節だけを出さない。
      const [currentOverview, currentUnincludedFiles] = await Promise.all([
        configApi.overview(),
        configApi.unincludedFiles().catch(() => []),
      ]);
      setOverview(currentOverview);
      setUnincludedFiles(currentUnincludedFiles);
    } catch (error) {
      setProblem(toProblem(error));
    }
  }, [configApi]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 受け取った行き先はすぐに消す。残すと、あとでSSH Configを開くたびに、この行へ移ってしまう。
  useEffect(() => {
    if (target === null || target.request === handledTarget.current) return;
    handledTarget.current = target.request;
    onTargetHandled(target.request);
    setPendingJump(target);
  }, [onTargetHandled, target]);

  // URL がファイルを指していなければ、入口のファイルを開く。スマホの一覧と、ファイルを作る欄では、いま開いている
  // ファイル（下書きが残っていることがある）を替えない。
  useEffect(() => {
    const keepsOpenFile = locationPath === null && (compact || creatingFile) && requestedPath.current !== null;
    const path = keepsOpenFile ? requestedPath.current : locationPath ?? entryPath;
    if (path === null) return;
    const draftPath = heldPath.current;
    heldPath.current = null;
    if (path === requestedPath.current) return;
    if (draftPath === null) void openRef.current(path);
    else onNavigateLocation(configFileLocation({ kind: "file", path: draftPath }), { replace: true });
  }, [compact, creatingFile, entryPath, locationPath, onNavigateLocation]);

  useEffect(() => {
    if (pendingJump === null || file === null || file.file.path !== pendingJump.path) return;
    setPendingJump(null);
    setSelectedLine((previous) => ({ line: pendingJump.line, request: (previous?.request ?? 0) + 1 }));
    setJump(t("explorer.opened", { path: pendingJump.path, line: pendingJump.line }));
  }, [file, pendingJump, t]);

  function closePathTask() {
    setFileMenuTask(null);
    setPathInput("");
    setPathProblem("");
  }

  // closePathForm は、［ファイルを作成］の欄も含めて、パスを入れる欄を閉じる。
  function closePathForm() {
    if (creatingFile) leaveCreation();
    closePathTask();
  }

  function beginFileMenuTask(task: FileMenuTask) {
    closePathForm();
    setFileMenuTask(task);
  }

  function beginCreation() {
    closePathTask();
    onNavigateLocation(configFileLocation({ kind: "createFile" }));
  }

  // leaveCreation は、ファイルを作る欄を閉じて、開く前の場所（スマホでは一覧、PCでは開いているファイル）へ戻る。
  function leaveCreation() {
    const path = file?.file.path;
    const showsList = compact || path === undefined || path === entryPath;
    onNavigateLocation(configFileLocation(showsList ? { kind: "list" } : { kind: "file", path }), { stepBack: true });
  }

  function cancelPathTask() {
    closePathTask();
    if (creatingFile) leaveCreation();
  }

  function openFromList(path: string) {
    // 読めなかったファイルは、もう一度選ぶと読み直す。
    if (path === requestedPath.current && file === null && !opening) void open(path);
    const alreadyShown = !compact && !creatingFile && path === file?.file.path;
    if (!alreadyShown) onNavigateLocation(configFileLocation({ kind: "file", path }));
  }

  async function open(path: string) {
    requestedPath.current = path;
    const isCurrent = openGeneration.begin();
    const staysHere = watchStaying();
    setOpening(true);
    setFile(null);
    setDraft("");
    closePathTask();
    try {
      const loaded = await configApi.file(path);
      if (!isCurrent()) return;
      if (!loaded.exists && path !== entryPath) {
        // 履歴に残った URL のファイルが、もう無い。空のファイルとして出さず、一覧に戻す。
        requestedPath.current = null;
        if (staysHere()) onNavigateLocation(configFileLocation({ kind: "list" }), { replace: true });
        return;
      }
      setFile(loaded);
      setDraft(loaded.contents);
      setUndoneOverDraft(false);
      setPreview(null);
      setProblem(null);
      setConfirmingDelete(false);
    } catch (error) {
      if (!isCurrent()) return;
      setProblem(toProblem(error));
    } finally {
      if (isCurrent()) setOpening(false);
    }
  }

  const openRef = useRef(open);
  openRef.current = open;

  // perform は、操作を一つ走らせる。失敗は理由をプレビューの欄（削除なら確認ダイアログの中、パスを入れる操作なら
  // 欄の下）に出し、古いプレビューは残さない。成功を伝えるのは work の役目である。結果が画面のどこにも
  // 残らない操作があるので、書き込みはどれもトーストで知らせる。
  async function perform(operation: ConfigOperation, work: () => Promise<void>) {
    await pending.start(operation, async () => {
      setProblem(null);
      try {
        await work();
      } catch (error) {
        setPreview(null);
        setRefusedOperation(operation);
        const refused = toProblem(error);
        const underPath = operation === pathTask ? pathTaskProblem(t, operation, refused) : null;
        if (underPath === null) setProblem(refused);
        else setPathProblem(underPath);
      }
    });
  }

  function reportWritten(message: string) {
    showToast(message, { tone: "success" });
  }

  // typedPath は、欄の値を ~/.ssh からの相対パスにする。~/.ssh の外を指していれば、
  // 欄の下に理由を出して null を返す。
  function typedPath(): string | null {
    const resolved = sshDirectoryPath(pathInput);
    if ("outside" in resolved) {
      setPathProblem(t("explorer.pathOutsideSSHDirectory"));
      return null;
    }
    setPathProblem("");
    return resolved.relative === "" ? null : resolved.relative;
  }

  async function renameFile() {
    if (file === null || file.file.path === undefined) return;
    const path = file.file.path;
    const destinationPath = typedPath();
    if (destinationPath === null) return;
    await perform("rename", async () => {
      const staysHere = watchStaying();
      const result = await configApi.save({
        kind: "file_rename",
        path,
        base: file.contents,
        destinationPath,
      });
      reportWritten(t("explorer.renamedFile", { path: destinationPath }));
      setPreview(result.preview);
      await reload();
      if (staysHere()) onNavigateLocation(configFileLocation({ kind: "file", path: destinationPath }), { replace: true });
    });
  }

  async function deleteFile() {
    if (file === null || file.file.path === undefined) return;
    const path = file.file.path;
    await perform("delete", async () => {
      const staysHere = watchStaying();
      const result = await configApi.save({
        kind: "file_delete",
        path,
        base: file.contents,
      });
      // 取り消しても、消したファイルは開き直さない。開くかは、ユーザーが一覧で選ぶ。
      const deletion = undoableDeletionOf(result.undoSeconds, async () => {
        await configApi.undoChange(result.transactionId);
      });
      tellDeleted(t(deletion === null ? "explorer.deletedFile" : "explorer.deletedFileUndoable", { path }), deletion);
      setPreview(result.preview);
      setConfirmingDelete(false);
      if (requestedPath.current === path) {
        requestedPath.current = null;
        setFile(null);
        setDraft("");
      }
      if (staysHere()) onNavigateLocation(configFileLocation({ kind: "list" }), { stepBack: true });
      await reload();
    });
  }

  // 書き換えるのは開いているファイルではなく ~/.ssh/config なので、差分を見せてから保存させる。
  async function previewIncludeAdd(path: string) {
    closePathForm();
    await perform("previewIncludeAdd", async () => {
      const includeAddPreview = await configApi.preview({ kind: "include_add", path });
      // 待つあいだに別のファイルへ移っていたら、その画面の［保存］が、見せた差分と違うファイルを追加してしまう。
      if (requestedPath.current === path) setPreview(includeAddPreview);
    });
  }

  async function saveIncludeAdd(path: string) {
    await perform("save", async () => {
      await configApi.save({ kind: "include_add", path });
      reportWritten(t("explorer.addedToInclude", { path }));
      setPreview(null);
      await reload();
    });
  }

  // 作ったファイルを開くので、いまの下書きは消える。呼び手が先に破棄を確かめる。
  async function createFile() {
    const path = typedPath();
    if (path === null) return;
    await perform("createFile", async () => {
      const staysHere = watchStaying();
      await configApi.createFile(path, "# created by sshc\n");
      reportWritten(t("explorer.createdFile", { path }));
      await reload();
      if (staysHere()) onNavigateLocation(configFileLocation({ kind: "file", path }), { replace: true });
    });
  }

  async function createDirectory() {
    const path = typedPath();
    if (path === null) return;
    await perform("createDirectory", async () => {
      await configApi.save({ kind: "directory_create", path });
      reportWritten(t("explorer.createdDirectory", { path }));
      closePathTask();
      await reload();
    });
  }

  async function deleteDirectory() {
    const path = typedPath();
    if (path === null) return;
    await perform("deleteDirectory", async () => {
      await configApi.save({ kind: "directory_delete", path });
      reportWritten(t("explorer.deletedDirectory", { path }));
      closePathTask();
      await reload();
    });
  }

  function submitPathTask(task: ConfigPathTask) {
    // 名前を変えたファイルは開き直すので、欄を開いたあとに始めた編集は消える。消さずに、欄の下で
    // 先に保存するか開き直すよう伝える。
    if (task === "rename" && modified) {
      setPathProblem(t("explorer.saveOrDiscardFirst"));
      return;
    }
    if (task === "createFile") draftDiscard.confirmBefore(() => void createFile());
    else if (task === "createDirectory") void createDirectory();
    else if (task === "deleteDirectory") void deleteDirectory();
    else void renameFile();
  }

  async function run(action: "preview" | "save") {
    if (file === null || file.file.path === undefined) return;
    const request = {
      kind: "file_raw" as const,
      path: file.file.path,
      base: file.contents,
      raw: draft,
    };
    await perform(action, async () => {
      if (action === "preview") {
        setPreview(await configApi.preview(request));
        return;
      }
      const result = await configApi.save(request);
      reportWritten(t("explorer.savedFile", { path: request.path }));
      setPreview(result.preview);
      await reload();
      // 保存を待つあいだに別のファイルへ移っていたら、保存したファイルを開き直さない。
      if (requestedPath.current === request.path) await open(request.path);
    });
  }

  const saveBar = useSaveBarSlot();
  const modified = file !== null && draft !== file.contents;
  // addingToInclude は、Include に追加する差分を見せて、保存するかを待っているか。
  const addingToInclude = preview?.operation === includeAddOperation;
  useDraftHeldOnLock(fileDraftName, modified ? { file, draft } satisfies FileDraft : null);
  const editing = useRef({ file, draft });
  editing.current = { file, draft };
  // 取り消しは設定ファイルを書き戻すので、開いているファイルも読み直す。手で編集しているあいだは、打ったものを残し、
  // 書き戻したあとの中身に当て直す。前の中身を前提にしたままだと、sshc エンジンが保存を断る。
  useDeletionUndone(() => {
    void reload();
    if (file?.file.path === undefined) return;
    if (modified) void reapplyDraftAfterUndo(file, file.file.path);
    else void open(file.file.path);
  });

  async function reapplyDraftAfterUndo(edited: FileContents, path: string) {
    try {
      const restored = await configApi.file(path);
      const current = editing.current;
      // 読むあいだに、保存したか、ほかのファイルを開いた。
      if (current.file !== edited) return;
      const reapplied = reapplyEdit({ before: edited.contents, edited: current.draft, after: restored.contents });
      if (reapplied !== null) {
        setFile(restored);
        setDraft(reapplied);
        return;
      }
      setUndoneOverDraft(true);
      setPreview(null);
      // 前の中身を前提にした確認は断られ、断りに2つの違いが載る。
      await configApi.preview({ kind: "file_raw", path, base: edited.contents, raw: current.draft });
    } catch (error) {
      setProblem(toProblem(error));
    }
  }

  // 下の帯の［保存］は1つなので、本文を編集し始めたら、Include に追加する保存は取りやめる。
  function editDraft(edited: string) {
    setDraft(edited);
    if (addingToInclude && edited !== file?.contents) setPreview(null);
  }

  function discardDraft() {
    // ファイルが変わったために保存を断られたのなら、読んである中身も古い。読み直さないと、次の編集も断られる。
    if (problem?.code === "config_conflict" && file?.file.path !== undefined) void open(file.file.path);
    else setDraft(file?.contents ?? "");
  }

  // 同じファイルのままの移動は下書きを捨てない。スマホの一覧へ戻るときも、下書きを残したまま一覧を見せる。
  const editedPath = file?.file.path ?? null;
  const keepsDraft = useCallback((next: BrowserLocation) => {
    if (next.pathname !== sectionPath("Config")) return false;
    const nextTarget = parseConfigFileLocation(next);
    if (nextTarget.kind === "file") return nextTarget.path === editedPath;
    return nextTarget.kind === "createFile" || compact || editedPath === entryPath;
  }, [compact, editedPath, entryPath]);
  const draftDiscard = useDraftDiscardConfirmation({
    dirty: modified,
    heldOnLock: true,
    discard: discardDraft,
    navigationKeepsDraft: keepsDraft,
    onNavigationBlockerChange,
    onNavigateLocation,
  });

  const createButton = (enabled: boolean) => (
    <Button className="inline-flex shrink-0 items-center gap-1.5" disabled={!enabled} onClick={beginCreation}>
      <Icon name="plus" className="size-4" />
      {t("explorer.createFile")}
    </Button>
  );

  if (overview === null) {
    // 読み込むあいだも見出しと2つの列を出しておき、読み終えたときに画面が組み変わって見えないようにする。
    return (
      <PageBoard fill labelledBy="config-heading">
        <PageHeader title={t("explorer.pageTitle")} headingId="config-heading" actions={createButton(false)} className={workspaceHeaderLayout} />
        <div style={fixedListWidthStyle} className={workspaceColumnsLayout(compact)}>
          <div className={workspaceListPane(compact, false)}>
            {problem === null ? (
              <PanelState tone="loading" title={t("explorer.loading")} />
            ) : (
              <PanelState tone="failed" title={problem.message} {...(problem.detail === undefined ? {} : { detail: problem.detail })} action={<Button onClick={() => void reload()}>{t("shell.bootstrapRetry")}</Button>} />
            )}
          </div>
          {compact ? null : <div className="hidden md:block" />}
        </div>
      </PageBoard>
    );
  }

  const openPath = file?.file.path ?? file?.file.absolute ?? "";
  const editableFiles = overview.files.filter((node) => node.editable).length;
  const fileLocked = file === null || file.file.path === undefined || !file.editable || modified;
  const fileLockedReason = modified ? t("explorer.saveOrDiscardFirst") : undefined;
  const openRelativePath = file?.file.path;
  const addToIncludeActions: ActionMenuItem[] = openRelativePath === undefined || !isAddableToInclude(openRelativePath, unincludedFiles) ? [] : [
    { label: t("explorer.addToInclude"), onSelect: () => void previewIncludeAdd(openRelativePath), disabled: fileLocked || busy, title: fileLockedReason },
  ];
  const fileActions: ActionMenuItem[] = [
    ...addToIncludeActions,
    { label: t("explorer.renameFile"), onSelect: () => beginFileMenuTask("rename"), disabled: fileLocked || busy, title: fileLockedReason },
    { label: t("explorer.createDirectory"), onSelect: () => beginFileMenuTask("createDirectory"), disabled: busy },
    {
      label: t("explorer.deleteFile"),
      tone: "danger",
      disabled: fileLocked || busy,
      title: fileLockedReason,
      onSelect: () => {
        setProblem(null);
        setConfirmingDelete(true);
      },
    },
    { label: t("explorer.deleteDirectory"), tone: "danger", onSelect: () => beginFileMenuTask("deleteDirectory"), disabled: busy },
  ];
  // screenProblemMessage は、断られた理由のうち、この画面のほうがよく知っているものの文である。
  function screenProblemMessage(): string | undefined {
    if (undoneOverDraft && problem?.code === "config_conflict") return t("explorer.undoneOverDraft");
    // 保存を断る文は「編集内容は画面上に残っています」と言う。Include への追加では、何も編集していない。
    if (refusedOperation === "previewIncludeAdd" && problem?.code === "config_syntax_error") {
      return t("explorer.addToIncludeSyntaxError", { path: problem.path ?? openPath, line: problem.line ?? 0, column: problem.column ?? 0 });
    }
    return undefined;
  }
  const problemMessage = screenProblemMessage();
  // 削除の確認ダイアログは、同じ失敗を自分の中に出す。背面にも出すと、スクリーンリーダーが同じ文を 2 回読み上げる。
  const shownProblem = confirmingDelete ? null : problem;
  const hasResult = preview !== null || (problem?.conflict ?? null) !== null || shownProblem !== null;

  return (
    <>
      <PageBoard fill labelledBy="config-heading">
        {compact && showingDetail ? <h2 id="config-heading" className="sr-only">{t("explorer.pageTitle")}</h2> : (
          <PageHeader
            title={t("explorer.pageTitle")}
            headingId="config-heading"
            meta={t("explorer.summary", { files: overview.files.length, editable: editableFiles, diagnostics: overview.diagnostics.length })}
            actions={createButton(true)}
            className={workspaceHeaderLayout}
          />
        )}
        <div style={fixedListWidthStyle} className={workspaceColumnsLayout(compact)}>
          <section aria-labelledby="explorer-heading" className={workspaceListPane(compact, showingDetail)}>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2 pt-3.5">
              <h3 id="explorer-heading" className="px-2.5 pb-1 pt-2.5 text-xs text-ink-faint">{t("explorer.hierarchy")}</h3>
              <ConfigFileList files={overview.files} openPath={openPath} onOpen={openFromList} />
              <UnincludedFileList paths={unincludedFiles} openPath={openPath} onOpen={openFromList} />
            </div>
            <ConfigDiagnostics diagnostics={overview.diagnostics} />
          </section>

          <section aria-busy={opening} className={workspaceDetailPane(compact, showingDetail)}>
            <SaveBarSlotContext.Provider value={saveBar.slot}>
            {compact ? (
              <Button className="mb-3 w-fit" onClick={() => onNavigateLocation(configFileLocation({ kind: "list" }), { stepBack: true })}>{t("explorer.allFiles")}</Button>
            ) : null}
            {file === null || opening ? null : (
              <ConfigFileHead
                file={file}
                modified={modified}
                actions={fileActions}
                previewing={busyWith("preview")}
                busy={busy}
                onPreview={() => void run("preview")}
              />
            )}
            {pathTask === null ? null : (
              <ConfigPathForm
                task={pathTask}
                path={pathInput}
                currentPath={file?.file.path ?? ""}
                problem={pathProblem}
                submitting={busyWith(pathTask)}
                busy={busy}
                onPathChange={(path) => {
                  setPathInput(path);
                  setPathProblem("");
                }}
                onSubmit={() => submitPathTask(pathTask)}
                onCancel={cancelPathTask}
              />
            )}
            {jump === "" ? null : <p aria-live="polite" className="mb-2 text-xs text-ink-faint">{jump}</p>}
            {hasResult ? (
              <div className="mb-4">
                <SavePreviewPanel
                  preview={preview}
                  conflict={problem?.conflict ?? null}
                  problem={shownProblem}
                  {...(problemMessage === undefined ? {} : { problemMessage })}
                />
              </div>
            ) : null}
            {opening ? <PanelState tone="loading" title={t("explorer.loading")} className="flex-1" /> : file === null ? (
              <EmptyState icon="config" title={t("explorer.emptyHeading")} detail={t("explorer.selectFile")} />
            ) : (
              <>
                <div className="min-h-80 flex-1 md:min-h-64">
                  <CodeField
                    label={t("explorer.fileText", { path: file.file.path ?? file.file.absolute })}
                    language="ssh-config"
                    fill
                    value={draft}
                    onChange={editDraft}
                    disabled={!file.editable}
                    markers={diagnosticMarkers}
                    selectedLine={selectedLine}
                  />
                </div>
                <p className="mt-2.5 shrink-0 text-xs text-ink-faint">{t("explorer.formatKept")}</p>
                {modified ? (
                  <DraftSaveBar
                    saving={busyWith("save")}
                    saveDisabled={!file.editable || busy}
                    discardDisabled={busy}
                    onDiscard={discardDraft}
                    onSave={() => void run("save")}
                  />
                ) : addingToInclude && openRelativePath !== undefined ? (
                  <DraftSaveBar
                    saving={busyWith("save")}
                    saveDisabled={busy}
                    discardDisabled={busy}
                    note={t("explorer.addToIncludePending")}
                    onDiscard={() => setPreview(null)}
                    onSave={() => void saveIncludeAdd(openRelativePath)}
                  />
                ) : null}
              </>
            )}
            <div ref={saveBar.slotRef} className={saveBarSlotClass} />
            </SaveBarSlotContext.Provider>
          </section>
        </div>
      </PageBoard>
      {draftDiscard.confirming ? (
        <DiscardDraftDialog id="config-draft-discard-heading" onConfirm={draftDiscard.confirmDiscard} onCancel={draftDiscard.keepEditing} />
      ) : null}
      {confirmingDelete && file?.file.path !== undefined ? (
        <ConfirmDialog
          id="config-file-delete-heading"
          heading={t("explorer.deleteFile")}
          body={<div className="flex flex-col gap-2 text-sm text-ink-muted"><p className="break-all font-mono">{file.file.path}</p><p>{t("explorer.deleteIsRecoverable")}</p></div>}
          confirmLabel={t("explorer.confirmDelete")}
          busyLabel={t("busy.deleting")}
          cancelLabel={t("explorer.cancelDelete")}
          onConfirm={deleteFile}
          onCancel={() => setConfirmingDelete(false)}
          error={problem === null ? "" : saveProblemMessage(problem, t)}
        />
      ) : null}
    </>
  );
}
