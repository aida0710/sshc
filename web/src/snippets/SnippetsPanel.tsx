import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslate } from "../i18n/context";
import { EmptyState } from "../ui/EmptyState";
import { Icon } from "../ui/icons";
import { InlinePanel } from "../ui/InlinePanel";
import { PageBoard } from "../ui/PageBoard";
import { PageHeader } from "../ui/page";
import { Button, Notice } from "../ui/surface";
import { useAsyncOperation, type RunOptions } from "../ui/useAsyncOperation";
import { usePendingAction } from "../ui/usePendingAction";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { DiscardDraftDialog } from "../ui/DiscardDraftDialog";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import {
  fixedListWidthStyle,
  workspaceColumnsLayout,
  workspaceDetailPane,
  workspaceHeaderLayout,
  workspaceListPane,
} from "../ui/workspaceLayout";
import type { BrowserLocation, NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import { parseSnippetLocation, snippetLocation, type SnippetTarget } from "../routing/snippetRoute";
import { useDraftHeldOnLock, useHeldDraft } from "../routing/useDraftAcrossLock";
import { useDraftDiscardConfirmation } from "../routing/useDraftDiscardConfirmation";
import { useStayingCheck } from "../routing/useStayingCheck";
import { saveBarSlotClass, SaveBarSlotContext, useSaveBarSlot } from "../ui/saveBarSlot";
import { usePolling } from "../ui/usePolling";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { useToast } from "../ui/useToast";
import { describeSnippetFailure } from "./snippetFailure";
import { inputsOfVariables } from "./snippetInputs";
import { variablesFor } from "./snippetVariables";
import { useSnippetInputCheck } from "./useSnippetInputCheck";
import { useSnippetInputsLostOnLock } from "./useSnippetInputsLostOnLock";
import { hasSteps, templateText } from "./snippetKind";
import { startupAliasesOf, startupAssignmentOf } from "./startupAssignment";
import { SnippetList, type SnippetLibraryState } from "./SnippetList";
import { SnippetEditor } from "./SnippetEditor";
import { SnippetRunSection } from "./SnippetRunSection";
import { SnippetStartupSection } from "./SnippetStartupSection";
import { useEngineApis } from "../shell/engineApis";
import {
  type Job,
  type Preview,
  type Snippet,
  type SnippetDraft,
  type SnippetVariable,
  type Startup,
} from "./api";

// A command's per-host output should feel live without hammering the engine.
const snippetJobPollIntervalMs = 600;

// SnippetAction は、この画面が engine に頼む操作である。一度に一つだけ走らせ、押したボタン
// だけに回転の印を出す。
type SnippetAction = "save" | "remove" | "preview" | "run" | "cancel" | "setStartup" | "clearStartup";

const nothingOpened: SnippetTarget = { kind: "none" };

// OpenedDraft は、開いているスニペットと、保存していないその編集欄である。流すときに入れる値は含まない。
type OpenedDraft = { opened: SnippetTarget; draft: SnippetDraft };
const snippetDraftName = "snippet";

const blank: SnippetDraft = {
  name: "",
  description: "",
  command: "",
  variables: [],
};

// draftOf は、保存済みのスニペット（新規なら空）を編集欄の形にする。未保存の変更の
// 有無は、編集欄をこれと比べて決める。
function draftOf(snippet: Snippet | null): SnippetDraft {
  return snippet === null
    ? blank
    : {
        name: snippet.name,
        description: snippet.description ?? "",
        command: snippet.command,
        ...(hasSteps(snippet) ? { steps: snippet.steps ?? [] } : {}),
        ...(snippet.waitSeconds === undefined ? {} : { waitSeconds: snippet.waitSeconds }),
        variables: snippet.variables,
      };
}

export function SnippetsPanel({
  aliases,
  aliasesRead = true,
  location,
  onNavigationBlockerChange,
  onNavigateLocation,
}: {
  aliases: string[];
  // aliasesRead は、aliases を設定から読み終えたかである。読み終えるまで、割り当ての接続先が一覧にないとは判断しない。
  aliasesRead?: boolean;
  location: BrowserLocation;
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation: (url: string, options?: NavigateLocationOptions) => void;
}) {
  const t = useTranslate();
  // スニペットは、選んでいる sshc エンジン（リモートセッション）のもの。流すのもそのエンジンが行う。
  const { snippets: snippetsApi } = useEngineApis();
  const showToast = useToast();
  const compact = useMediaQuery(mobileViewportQuery);
  const saveBar = useSaveBarSlot();
  const watchStaying = useStayingCheck(location);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [startupAssignments, setStartupAssignments] = useState<Startup[]>([]);
  const held = useHeldDraft<OpenedDraft>(snippetDraftName);
  // opened は、右の列に開いているもの。URL が指すものに合わせる。none のあいだ、PCでは選ぶよう促し、スマホでは一覧を見せる。
  const [opened, setOpened] = useState<SnippetTarget>(held?.opened ?? nothingOpened);
  const [draft, setDraft] = useState<SnippetDraft>(held?.draft ?? blank);
  const [targets, setTargets] = useState<string[]>([]);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [chosenStartupAlias, setChosenStartupAlias] = useState("");
  const [libraryState, setLibraryState] = useState<SnippetLibraryState>("loading");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const operation = useAsyncOperation();
  const { clearError, touch } = operation;
  const pending = usePendingAction<SnippetAction>();
  // 応答を待つあいだに確認の前提が変わったら、届いた確認を出さない。
  const previewGeneration = useRequestGeneration();
  // 応答を待つあいだにほかのスニペットを開いたら、前のスニペットのジョブと失敗を出さない。値を変えただけでは捨てない。
  // 捨てると、始まったジョブを中止できなくなる。
  const openedGeneration = useRequestGeneration();
  const busy = pending.running !== null;
  // 失敗した理由は、押したボタンの所に出す。operation.error はどの操作の失敗でも立つので、最後に始めた操作を覚えておく。
  const [lastStarted, setLastStarted] = useState<SnippetAction | null>(null);
  const saveFailure = lastStarted === "save" ? operation.error : "";
  // failureBelow は、actions のどれかが失敗したときに、そのボタンの下に出す理由である。保存の失敗は、保存の帯に出す。
  const failureBelow = (...actions: SnippetAction[]) => (
    operation.error === "" || lastStarted === null || !actions.includes(lastStarted) ? null : (
      <InlinePanel className="mt-3"><Notice tone="danger" onDismiss={clearError}>{operation.error}</Notice></InlinePanel>
    )
  );
  const describeFailure = (error: unknown) => describeSnippetFailure(t, error);
  const selected = opened.kind === "saved" ? opened.id : null;
  const isUnlisted = (alias: string) => aliasesRead && !aliases.includes(alias);
  const assignedAliases = selected === null ? [] : startupAliasesOf(startupAssignments, selected);
  // ホストの一覧は後から届くので、選んだホストが一覧に無いあいだは、割り当ててあるホスト、無ければ先頭を選んでいると
  // みなす。select が表示するホストと、ボタンで送るホストを同じ値にする。
  const startupAlias = aliases.includes(chosenStartupAlias)
    ? chosenStartupAlias
    : (aliases.find((alias) => assignedAliases.includes(alias)) ?? aliases[0] ?? "");
  const current = useMemo(
    () => snippets.find((snippet) => snippet.id === selected) ?? null,
    [snippets, selected],
  );
  // 保存済みのスニペットを開いていても、一覧を読めるまでは保存済みの名前が分からない（ロックを解除した直後など）。
  // そのあいだは下書きの名前を保存済みの名前とみなし、変えていない名前を誤りにしない。変えた名前は、保存のときに
  // sshc エンジンが確かめる。
  const savedName = opened.kind === "saved" ? (current?.name ?? draft.name.trim()) : undefined;
  const staleStartupAliases = startupAssignments
    .filter((assignment) => assignment.stale && !isUnlisted(assignment.alias))
    .map((assignment) => assignment.alias);
  const draftVariables = variablesFor(templateText(draft), draft.variables);
  const detailPane = useRef<HTMLDivElement>(null);
  const { inputErrors, stopForInputs } = useSnippetInputCheck({ snippetId: selected ?? "", variables: draftVariables, inputs, containerRef: detailPane });
  // savedVariables は、確認と割り当てに使う保存済みのスニペットの変数である。
  const savedVariables = current?.variables ?? [];
  // sentInputs は、エンジンへ送る変数の値である。コマンドから消して保存した変数の値は、知らない変数として断られるので除く。
  const sentInputs = inputsOfVariables([...savedVariables, ...draftVariables], inputs);
  const draftChanged = JSON.stringify(draft) !== JSON.stringify(draftOf(current));
  function discardDraft() {
    setDraft(draftOf(current));
    clearError();
    touch();
  }

  // 開いているものへの移動は、下書きを捨てない。
  const keepsDraft = useCallback(
    (next: BrowserLocation) => `${next.pathname}${next.search}` === snippetLocation(opened),
    [opened],
  );
  const draftDiscard = useDraftDiscardConfirmation({
    dirty: draftChanged,
    heldOnLock: true,
    discard: discardDraft,
    navigationKeepsDraft: keepsDraft,
    onNavigationBlockerChange,
    onNavigateLocation,
  });

  useDraftHeldOnLock(snippetDraftName, draftChanged ? { opened, draft } satisfies OpenedDraft : null);
  useSnippetInputsLostOnLock(draftVariables, inputs);

  const reload = useCallback(async () => {
    const library = await snippetsApi.library();
    setSnippets(library.snippets);
    setStartupAssignments(library.startup);
    setLibraryState("ready");
  }, [snippetsApi]);

  // 読めなかった一覧を「保存済みスニペットはありません」と見せないように、読み込みの
  // 状態を持つ。
  const loadLibrary = useCallback(async () => {
    setLibraryState("loading");
    try {
      await reload();
    } catch {
      setLibraryState("failed");
    }
  }, [reload]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  // forgetPreview は、出している確認を消し、待っている確認も届いたら捨てるようにする。
  const forgetPreview = useCallback(() => {
    previewGeneration.retire();
    setPreview(null);
  }, [previewGeneration]);

  // forgetRunState は、開くものを替えたときに、前のスニペットに入れた値・確認・実行の結果を捨てる。
  const forgetRunState = useCallback(() => {
    openedGeneration.retire();
    forgetPreview();
    setInputs({});
    setJob(null);
    setChosenStartupAlias("");
    clearError();
    touch();
  }, [clearError, forgetPreview, openedGeneration, touch]);

  const openSnippet = useCallback((snippet: Snippet) => {
    setOpened({ kind: "saved", id: snippet.id });
    setDraft(draftOf(snippet));
    forgetRunState();
  }, [forgetRunState]);

  const openNewSnippet = useCallback(() => {
    setOpened({ kind: "new" });
    setDraft(blank);
    forgetRunState();
  }, [forgetRunState]);

  const closeEditor = useCallback(() => {
    setOpened(nothingOpened);
    setDraft(blank);
    forgetRunState();
  }, [forgetRunState]);

  // changeDraft は、編集欄の入力を変える。変えた時点で、前の保存の成功はもう今の入力を指さない。
  // コマンドが変われば、確認した展開結果ももう今のコマンドではない。
  function changeDraft(next: SnippetDraft) {
    if (templateText(next) !== templateText(draft)) forgetPreview();
    setDraft(next);
    touch();
  }

  // 失敗は operation が文にし、押したボタンの所に出すので、pending.start は断られても reject しない。
  function perform<T>(action: SnippetAction, work: () => Promise<T>, options: Pick<RunOptions<T>, "apply"> = {}) {
    return pending.start(action, () => {
      setLastStarted(action);
      const stillOpened = openedGeneration.observe();
      return operation.run(work, { ...options, describe: (error) => (stillOpened() ? describeFailure(error) : "") });
    });
  }

  // heldTarget は、ロックの前から残した下書きで開いているもの。ロックのあいだに URL が替わっていても開いたままにし、URL を
  // それに合わせる。
  const heldTarget = useRef(held?.opened ?? null);
  // 開く・閉じる操作（一覧・［戻る］・コマンドパレット）は URL を替え、編集欄はここで URL に合わせる。
  useEffect(() => {
    if (heldTarget.current !== null) {
      const heldURL = snippetLocation(heldTarget.current);
      heldTarget.current = null;
      if (heldURL !== `${location.pathname}${location.search}`) {
        onNavigateLocation(heldURL, { replace: true });
        return;
      }
    }
    const target = parseSnippetLocation(location);
    if (target.kind !== "saved") {
      if (opened.kind === target.kind) return;
      if (target.kind === "new") openNewSnippet();
      else closeEditor();
      return;
    }
    if (libraryState !== "ready" || (opened.kind === "saved" && opened.id === target.id)) return;
    const snippet = snippets.find((candidate) => candidate.id === target.id);
    if (snippet === undefined) onNavigateLocation(snippetLocation(nothingOpened), { replace: true });
    else openSnippet(snippet);
  }, [closeEditor, libraryState, location, onNavigateLocation, opened, openNewSnippet, openSnippet, snippets]);

  // show は、開くものを替える。編集欄に保存していない変更があれば、先に確かめる。
  function show(target: SnippetTarget, options?: NavigateLocationOptions) {
    draftDiscard.confirmBefore(() => onNavigateLocation(snippetLocation(target), options));
  }

  // Choosing another snippet, previewing again or cancelling stops the polling
  // while a question may still be on its way. Its answer is dropped, so it
  // cannot bring back a job the user has left under the snippet now shown.
  usePolling(async (isCurrent) => {
    if (job === null) return;
    const polled = await snippetsApi.job(job.id);
    if (isCurrent()) setJob(polled);
  }, { intervalMs: snippetJobPollIntervalMs, enabled: job?.status === "running", whileHidden: true });

  async function save() {
    await perform("save", async () => {
      const staysHere = watchStaying();
      const stillOpened = openedGeneration.observe();
      const value = { ...draft, name: draft.name.trim(), variables: draftVariables };
      const saved =
        selected === null
          ? await snippetsApi.create(value)
          : await snippetsApi.update(selected, value);
      await reload();
      showToast(t("draft.saved"), { tone: "success" });
      if (!staysHere()) return;
      if (!stillOpened()) {
        // 待つあいだに離れて戻ったときは、保存する前の内容を開いているので、開き直す。
        if (selected !== null) openSnippet(saved);
        return;
      }
      // 開いているものは替わらないので、変数の値、ジョブ、選んだ接続先は残す。待つあいだに入力した変更も残す。
      setDraft((latest) => (latest === draft ? draftOf(saved) : latest));
      // 保存で更新日時が変わると、保存する前の確認では実行できない。
      forgetPreview();
      if (selected !== null) return;
      setOpened({ kind: "saved", id: saved.id });
      // 新しいスニペットは、いまの項目を保存したものに替える。開いているものは同じなので、破棄を確かめない。
      onNavigationBlockerChange?.(null);
      onNavigateLocation(snippetLocation({ kind: "saved", id: saved.id }), { replace: true });
    });
  }

  async function makePreview() {
    if (selected === null || targets.length === 0) return;
    clearError();
    if (stopForInputs(savedVariables)) return;
    setJob(null);
    const isCurrent = previewGeneration.begin();
    await perform("preview", () => snippetsApi.preview(selected, targets, sentInputs), {
      apply: (shown) => {
        if (isCurrent()) setPreview(shown);
      },
    });
  }

  async function run() {
    if (preview === null) return;
    const stillOpened = openedGeneration.observe();
    await perform("run", async () => {
      try {
        return await snippetsApi.start(preview, targets, sentInputs);
      } finally {
        // 確認は1回の実行にしか使えないので、断られたときも消して、もう一度確認するところから始める。
        forgetPreview();
      }
    }, {
      apply: (started) => {
        if (stillOpened()) setJob(started);
      },
    });
  }

  // 取り消しの前にジョブが終わると、サーバーは 409 snippet_job_finished で断る。
  async function cancelJob(jobId: string) {
    const stillOpened = openedGeneration.observe();
    await perform("cancel", () => snippetsApi.cancel(jobId), {
      apply: (cancelled) => {
        if (stillOpened()) setJob(cancelled);
      },
    });
  }

  function updateVariable(name: string, update: Partial<SnippetVariable>) {
    changeDraft({
      ...draft,
      variables: draftVariables.map((variable) =>
        variable.name === name ? { ...variable, ...update } : variable,
      ),
    });
    forgetPreview();
  }

  function updateInputs(next: Record<string, string>) {
    setInputs(next);
    forgetPreview();
  }

  async function removeCurrent() {
    if (current === null) return;
    await perform("remove", async () => {
      const staysHere = watchStaying();
      await snippetsApi.remove(current.id);
      if (staysHere()) {
        onNavigationBlockerChange?.(null);
        onNavigateLocation(snippetLocation(nothingOpened), { stepBack: true });
      }
      await reload();
    });
  }

  async function assignStartup(snippetId: string) {
    if (startupAlias === "") return;
    clearError();
    if (stopForInputs(savedVariables)) return;
    // 割り当てが変わっても、操作した接続先を選んだままにする。
    setChosenStartupAlias(startupAlias);
    await perform("setStartup", async () => {
      await snippetsApi.setStartup(startupAlias, snippetId, sentInputs);
      await reload();
    });
  }

  async function clearStartup(alias: string) {
    // 一覧にない接続先は選択肢にないので、選んである接続先を変えない。
    if (!isUnlisted(alias)) setChosenStartupAlias(alias);
    await perform("clearStartup", async () => {
      await snippetsApi.setStartup(alias, "", {});
      await reload();
    });
  }

  const addButton = (
    <Button kind="primary" className="inline-flex shrink-0 items-center gap-1.5" onClick={() => show({ kind: "new" })}>
      <Icon name="plus" className="size-4" />
      {t("snippets.new")}
    </Button>
  );
  const emptyLibrary = <EmptyState icon="snippets" title={t("snippets.emptyHeading")} action={addButton} />;
  const detailOpen = opened.kind !== "none";
  // 広い画面で何も開いていないあいだは、一覧に全幅を渡し、右側が「選択」だけで大きく空くのを避ける。
  const listAlone = !compact && !detailOpen && libraryState === "ready" && snippets.length > 0;

  return (
    <>
      <PageBoard fill labelledBy="snippets-heading">
        {/* スマホで編集欄を開いているあいだは、上のバーに［スニペットを追加］を残さず、見出しは読み上げ用に残す。 */}
        {compact && detailOpen ? <h2 id="snippets-heading" className="sr-only">{t("snippets.heading")}</h2> : (
          <PageHeader
            title={t("snippets.heading")}
            headingId="snippets-heading"
            meta={libraryState === "ready" ? t("snippets.count", { count: snippets.length }) : undefined}
            actions={addButton}
            className={workspaceHeaderLayout}
          />
        )}
        <div style={fixedListWidthStyle} className={workspaceColumnsLayout(compact, { listAlone })}>
          <div className={workspaceListPane(compact, detailOpen, { listAlone })}>
            <SnippetList
              libraryState={libraryState}
              snippets={snippets}
              openedId={selected}
              empty={compact ? emptyLibrary : null}
              onRetry={() => void loadLibrary()}
              onOpen={(snippet) => show({ kind: "saved", id: snippet.id })}
              columns={listAlone}
              phoneCard={compact}
            />
          </div>
          <div ref={detailPane} className={listAlone ? "hidden" : workspaceDetailPane(compact, detailOpen)}>
            <SaveBarSlotContext.Provider value={saveBar.slot}>
            {compact ? (
              <Button className="mb-3 w-fit" onClick={() => show(nothingOpened, { stepBack: true })}>
                {t("snippets.allSnippets")}
              </Button>
            ) : null}
            {opened.kind === "none" ? (
              // スマホでは何も開いていないあいだ一覧だけを見せるので、空の状態は一覧の側に出す。
              compact || libraryState !== "ready" ? null : snippets.length === 0 ? emptyLibrary : (
                <EmptyState icon="snippets" title={t("snippets.chooseHeading")} action={addButton} />
              )
            ) : (
              <div className={compact ? "flex flex-col gap-3" : "flex flex-col gap-5 [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0"}>
                <SnippetEditor
                  heading={current?.name ?? t("snippets.newHeading")}
                  savedName={savedName}
                  draft={draft}
                  variables={draftVariables}
                  inputs={inputs}
                  inputErrors={inputErrors}
                  changed={draftChanged}
                  saveFailure={saveFailure}
                  deleteFailure={failureBelow("remove")}
                  deletable={current !== null}
                  saving={pending.running === "save"}
                  deleting={pending.running === "remove"}
                  busy={busy}
                  onDraftChange={changeDraft}
                  onVariableChange={updateVariable}
                  onInputsChange={updateInputs}
                  onDiscard={discardDraft}
                  onSave={() => void save()}
                  onDelete={() => setConfirmingDelete(true)}
                />
                {current === null ? null : (
                  <>
                    {/* 手順は接続した直後のシェルの出力を待つものなので、複数の接続先での実行には出さない。 */}
                    {hasSteps(current) ? null : <SnippetRunSection
                      aliases={aliases}
                      targets={targets}
                      preview={preview}
                      job={job}
                      previewing={pending.running === "preview"}
                      running={pending.running === "run"}
                      cancelling={pending.running === "cancel"}
                      busy={busy}
                      startFailure={failureBelow("preview", "run")}
                      cancelFailure={failureBelow("cancel")}
                      onTargetsChange={(next) => {
                        setTargets(next);
                        forgetPreview();
                      }}
                      onPreview={() => void makePreview()}
                      onRun={() => void run()}
                      onCancel={(jobId) => void cancelJob(jobId)}
                    />}
                    <SnippetStartupSection
                      aliases={aliases}
                      alias={startupAlias}
                      assignment={startupAssignmentOf({ snippets, startup: startupAssignments }, startupAlias, current.id)}
                      assignedAliases={assignedAliases.filter((alias) => !isUnlisted(alias))}
                      unlistedAliases={assignedAliases.filter(isUnlisted)}
                      staleAliases={staleStartupAliases}
                      sendsSecrets={draftVariables.some((variable) => variable.type === "secret")}
                      assigning={pending.running === "setStartup"}
                      busy={busy}
                      failure={failureBelow("setStartup", "clearStartup")}
                      onAliasChange={setChosenStartupAlias}
                      onAssign={() => void assignStartup(current.id)}
                      onClear={(alias) => void clearStartup(alias)}
                    />
                  </>
                )}
              </div>
            )}
            <div ref={saveBar.slotRef} className={saveBarSlotClass} />
            </SaveBarSlotContext.Provider>
          </div>
        </div>
      </PageBoard>
      {draftDiscard.confirming ? (
        <DiscardDraftDialog id="snippet-draft-discard-heading" onConfirm={draftDiscard.confirmDiscard} onCancel={draftDiscard.keepEditing} />
      ) : null}
      {confirmingDelete && current !== null ? (
        <ConfirmDialog
          id="snippet-delete-heading"
          heading={t("snippets.deleteHeading", { name: current.name })}
          body={<p className="text-sm text-ink-muted">{t("snippets.deleteBody")}</p>}
          confirmLabel={t("snippets.confirmDelete")}
          busyLabel={null}
          cancelLabel={t("snippets.deleteCancel")}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            void removeCurrent();
          }}
        />
      ) : null}
    </>
  );
}
