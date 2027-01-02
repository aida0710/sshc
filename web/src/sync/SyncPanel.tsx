import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { VaultApi } from "../api/vault";
import type { SyncApi, PushResponse, SyncHistoryDiff, SyncSetupExport } from "../api/sync";
import { useEngineApis } from "../shell/engineApis";
import { useLanguage, useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Button, Notice } from "../ui/surface";
import { InlinePanel } from "../ui/InlinePanel";
import { PanelState } from "../ui/PanelState";
import { useDraftDiscardConfirmation } from "../routing/useDraftDiscardConfirmation";
import type { NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import { SyncResultCard } from "./SyncResultCard";
import { SyncPageFrame } from "./SyncPageFrame";
import { SyncDetailsSection } from "./SyncDetailsSection";
import { receivingStoppedByRemote, useSyncStatus } from "./useSyncStatus";
import { SyncExclusionsPanel } from "./SyncExclusionsPanel";
import { useSyncSetupForm } from "./useSyncSetupForm";
import { useSyncSetupImport } from "./useSyncSetupImport";
import { lastRead, useSyncRemoteState } from "./useSyncRemoteState";
import { holdsUnsentRestore } from "./restoredSnapshot";
import { useSyncOperation, type SyncFailurePlace, type SyncRunOptions } from "./useSyncOperation";
import { useSyncPullPreview } from "./useSyncPullPreview";
import { SyncForcePushDialog } from "./SyncForcePushDialog";
import { SyncDirectionDialog } from "./SyncDirectionDialog";
import { SyncPullPreviewDialog } from "./SyncPullPreviewDialog";
import { SyncErrorNotice } from "./SyncErrorNotice";
import { SyncGeneratedKeyNotice } from "./SyncGeneratedKeyNotice";
import { SyncLeaveDialog } from "./SyncLeaveDialog";
import { useGeneratedSyncKey } from "./useGeneratedSyncKey";
import { SyncOverviewCard } from "./SyncOverviewCard";
import { SyncSettingsSection } from "./SyncSettingsSection";
import { SyncSetupExportSection } from "./SyncSetupExportSection";
import { SyncSetupImportSection } from "./SyncSetupImportSection";
import { SyncTransferCard } from "./SyncTransferCard";
import { SyncUnlockCard } from "./SyncUnlockCard";
import { syncAutoRemoteMovedKeys, syncRemoteDivergedKeys, syncRemoteMovedKeys } from "./syncMessageKeys";
import { remoteHeadStoppedSync } from "./syncOverviewActions";

// Setting the shared key needs the vault open; everything else is sync.
export type SyncPanelApi = SyncApi & Pick<VaultApi, "unlockVault">;

type SyncPanelProps = {
  api?: SyncPanelApi;
  // 除外ルールの変更を保存していないとき、作った暗号化キーをコピーしていないときに、離れる前に確かめる。
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation?: ((url: string, options?: NavigateLocationOptions) => void) | undefined;
};

// The three things to do, in order, before sync is set up.
function SyncFlowSteps() {
  const t = useTranslate();
  return (
    <ol aria-label={t("sync.flowHeading")} className="grid gap-2 sm:grid-cols-3">
      {["sync.flowBucket", "sync.flowKey", "sync.flowOperate"].map(
        (key, index) => (
          // The steps show only before sync is set up, so the first one (the bucket) is the one at hand.
          <li
            key={key}
            aria-current={index === 0 ? "step" : undefined}
            className={`flex min-h-11 items-center gap-2.5 rounded-inset px-3 text-ui ${index === 0 ? "bg-select-fill text-ink" : "bg-well text-ink-muted"}`}
          >
            <span className={`flex size-[22px] shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${index === 0 ? "bg-accent text-accent-ink" : "bg-ink/10 text-ink"}`}>
              {index + 1}
            </span>
            {t(key as MessageKey)}
          </li>
        ),
      )}
    </ol>
  );
}

export function SyncPanel({ api: givenApi, onNavigationBlockerChange, onNavigateLocation }: SyncPanelProps) {
  // 同期は、選んでいる sshc エンジン（リモートセッション）のもの。
  const engine = useEngineApis();
  const api = useMemo<SyncPanelApi>(() => givenApi ?? { ...engine.sync, ...engine.secrets }, [givenApi, engine]);
  const { locale, t } = useLanguage();
  const [exclusionsDirty, setExclusionsDirty] = useState(false);
  const discardExclusions = useRef<(() => void) | null>(null);
  const keepDiscardExclusions = useCallback((discard: (() => void) | null) => { discardExclusions.current = discard; }, []);
  const generatedKey = useGeneratedSyncKey();
  const form = useSyncSetupForm();
  const importForm = useSyncSetupImport();
  // The settings sealed for another machine, while their QR code is on the screen.
  const [exported, setExported] = useState<SyncSetupExport | null>(null);
  const [master, setMaster] = useState("");
  const {
    bucketState,
    historyState,
    selectedHistoryKey,
    bucketHistoryExpanded,
    pushDraft,
    pushDraftFailure,
    pushMessage,
    refreshBucket,
    refreshHistory,
    refreshPushDraft,
    resetBucket,
    resetHistory,
    resetPush,
    selectHistory: selectHistoryKey,
    toggleBucketHistory,
    editPushMessage,
    acceptPushMessage,
  } = useSyncRemoteState(api, t);
  const [historyDiff, setHistoryDiff] = useState<SyncHistoryDiff | null>(null);
  const [forcePushOpen, setForcePushOpen] = useState(false);
  const [directionOpen, setDirectionOpen] = useState(false);
  const operation = useSyncOperation(t);
  const {
    resultView,
    currentFailure,
    busy,
    creatingKey,
    execute,
    clearError,
    showNotice: setNotice,
    showResult: setResultView,
  } = operation;
  const error = currentFailure?.message ?? "";
  const errorCode = currentFailure?.code ?? "";
  // キーを作っている途中で離れると、できたキーを一度も表示できない。作っているあいだも、コピーしていないものとして扱う。
  const keyNotCopied = generatedKey.awaitingCopy || creatingKey;
  const leaving = useDraftDiscardConfirmation({
    dirty: exclusionsDirty || keyNotCopied,
    // コピーしていないキーは、ロックすると表示が消えるが、設定は保存済みなので、保存していない変更には数えない。
    heldOnLock: !exclusionsDirty,
    discard: () => {
      discardExclusions.current?.();
      if (generatedKey.generated !== null) generatedKey.settle(generatedKey.generated.value);
    },
    onNavigationBlockerChange,
    onNavigateLocation,
  });
  const pull = useSyncPullPreview();
  const {
    preview,
    historyKey: previewHistoryKey,
    acceptRemoteHead: previewAcceptRemoteHead,
    acceptedRemovals,
    resolve,
  } = pull;
  const { statusState, reload, adopt: adoptStatus, adoptAndRefresh } = useSyncStatus({
    api,
    refreshBucket,
    resetBucket,
    refreshHistory,
    resetHistory,
    refreshPushDraft,
    resetPush,
    clearError,
  });

  // remoteMovedMessage は、別のマシンが先に送信していて断られたときに、この方向と状態で画面にあるボタンのうち、次に押す
  // ものを案内する。
  function remoteMovedMessage(keys: typeof syncRemoteMovedKeys): string {
    if (statusState.phase !== "ready") return t(keys.both);
    const { value } = statusState;
    return t((remoteHeadStoppedSync(value) ? syncAutoRemoteMovedKeys : keys)[value.direction]);
  }

  async function run<T>(operation: () => Promise<T>, options: SyncRunOptions<T>) {
    await execute(operation, {
      ...options,
      explain: (code) => options.explain?.(code) || (code === "sync_remote_moved" ? remoteMovedMessage(syncRemoteMovedKeys) : ""),
      recover: async (code) => {
        if (
          code !== "sync_remote_moved" ||
          statusState.phase !== "ready" ||
          statusState.value.direction !== "pull"
        ) {
          return false;
        }
        const reloaded = await reload();
        // 自動の受信が止まっていれば、状態の行が同じことを言う。止まっていなければ、断られた理由をここで言う。
        return reloaded === null || receivingStoppedByRemote(reloaded);
      },
    });
  }

  async function previewWith(choice?: "local" | "remote", historyKey?: string) {
    pull.prepare(choice, historyKey);
    await run(() => api.pullSnapshot({ apply: false, resolve: choice, historyKey }), {
      place: historyKey === undefined ? "overview" : "history",
      apply: (next) => {
        pull.show(next);
        setResultView({ kind: "preview", result: next });
        setNotice(
          next.written.length + next.removed.length + next.conflicts.length ===
            0
            ? t("sync.alreadyMatches")
            : "",
        );
      },
      failure: t("sync.pullFailed"),
      explain: (code) => (code === "sync_remote_moved" ? remoteMovedMessage(syncRemoteDivergedKeys) : ""),
    });
  }

  async function previewCurrentRemoteHead() {
    pull.prepareRemoteHead();
    await run(() => api.pullSnapshot({ apply: false, resolve: "remote", acceptRemoteHead: true }), {
      place: "overview",
      apply: (next) => {
        pull.show(next);
        setResultView({ kind: "preview", result: next });
        setNotice(
          next.written.length + next.removed.length === 0
            ? t("sync.alreadyMatches")
            : "",
        );
      },
      failure: t("sync.pullFailed"),
    });
  }

  async function selectHistory(key: string) {
    selectHistoryKey(key);
    setHistoryDiff(null);
    await run(() => api.diffSyncHistory(key), {
      place: "history",
      apply: (next) => setHistoryDiff(next),
      failure: t("sync.historyDiffFailed"),
    });
  }

  // failureAt は、place のボタンで始めた操作の失敗を、そのボタンの下に置く知らせにする。ダイアログは同じ失敗を自分の
  // 中に出す。背面にも出すと、スクリーンリーダーが同じ文を2回読み上げる。
  function failureAt(place: SyncFailurePlace): ReactNode {
    if (currentFailure?.place !== place || forcePushOpen || directionOpen || preview !== null) return null;
    return (
      <InlinePanel>
        <SyncErrorNotice message={error} code={errorCode} onDismiss={clearError} />
      </InlinePanel>
    );
  }

  const { generated } = generatedKey;
  const generatedKeyNotice = generated === null ? null : (
    <SyncGeneratedKeyNotice value={generated.value} onCopied={() => generatedKey.settle(generated.value)} />
  );
  const leaveDialog = leaving.confirming ? (
    <SyncLeaveDialog
      keyNotCopied={keyNotCopied}
      exclusionsDirty={exclusionsDirty}
      onLeave={leaving.confirmDiscard}
      onStay={leaving.keepEditing}
    />
  ) : null;

  // frameWithoutStatus は、同期の状態をまだ出せない画面。キーを作った直後に状態を読めなくても、1回だけ表示するキーと、
  // 離れる前の確認は出す。
  function frameWithoutStatus(content: ReactNode) {
    return <SyncPageFrame>{generatedKeyNotice}{content}{leaveDialog}</SyncPageFrame>;
  }

  if (statusState.phase === "loading") {
    return frameWithoutStatus(<PanelState tone="loading" title={t("sync.loading")} />);
  }

  if (statusState.phase === "error") {
    return frameWithoutStatus(
      <Notice tone="danger" actions={<Button small onClick={() => void reload()}>{t("shell.bootstrapRetry")}</Button>}>
        {statusState.message}
      </Notice>,
    );
  }

  const status = statusState.value;

  if (status.locked) {
    return frameWithoutStatus(
      <SyncUnlockCard
        master={master}
        busy={busy}
        failure={failureAt("unlock")}
        onMasterChange={setMaster}
        onUnlock={() =>
          void run(() => api.unlockVault(master), {
            place: "unlock",
            apply: () => {
              setMaster("");
              void reload();
            },
            failure: t("sync.unlockFailed"),
            explain: (code) => (code === "vault_missing" ? t("sync.noVault") : ""),
          })
        }
      />,
    );
  }

  // Pushed or force-pushed: the engine's status and result replace what
  // the screen was showing, and everything derived from the bucket reloads.
  function adoptPush(next: PushResponse, noticeKey: "sync.pushed" | "sync.forcePushed") {
    pull.close();
    setResultView({ kind: "push", result: next.result });
    setNotice(t(noticeKey));
    // The message went out with this push, so the next draft may replace it.
    acceptPushMessage();
    adoptAndRefresh(next.status);
  }

  // 自動同期も同じ理由で失敗しているときは、同じ知らせを2か所に出さない。概要の知らせにファイルを示し、送信のボタンの下には
  // 重ねない。
  const failureSharedWithAuto =
    pushDraftFailure !== null && status.auto.phase === "failed" && status.auto.detail === pushDraftFailure.code ? pushDraftFailure : null;

  return (
    <SyncPageFrame>
      {status.configured ? null : <SyncFlowSteps />}

      {generated?.place === "page" ? generatedKeyNotice : null}

      {status.configured ? (
        <SyncOverviewCard
          status={status}
          busy={busy}
          failure={failureAt("overview")}
          autoSyncFailure={failureAt("autoSync")}
          autoFailureWithPath={failureSharedWithAuto?.message}
          onToggleAuto={(checked) =>
            void run(() => api.setAutoSync(checked), {
              place: "autoSync",
              apply: adoptStatus,
              failure: t("sync.autoFailed"),
            })
          }
          onSyncNow={() =>
            // The cycle sends its own message, so a message typed by hand stays for the next push.
            run(() => api.syncNow(), {
              place: "overview",
              apply: adoptAndRefresh,
              failure: t("sync.autoNowFailed"),
            })
          }
          onPreviewRemoteHead={previewCurrentRemoteHead}
          onPreview={() => previewWith(undefined)}
          onForcePush={() => {
            // 前の操作の失敗をダイアログの中に持ち込まない。
            clearError();
            setForcePushOpen(true);
          }}
          onChangeDirection={() => {
            clearError();
            setDirectionOpen(true);
          }}
        />
      ) : null}

      {status.configured && directionOpen ? (
        <SyncDirectionDialog
          api={api}
          current={status.direction}
          busy={busy}
          error={error}
          errorCode={errorCode}
          t={t}
          onClose={() => setDirectionOpen(false)}
          onSubmit={(direction) =>
            void run(() => api.setSyncDirection(direction), {
              place: "overview",
              apply: (next) => {
                setDirectionOpen(false);
                adoptAndRefresh(next);
                setNotice(t("sync.directionChanged"));
              },
              failure: t("sync.directionFailed"),
            })
          }
        />
      ) : null}

      {status.configured ? (
        <SyncExclusionsPanel
          api={api}
          lastSyncedAt={status.lastSyncedAt}
          onSaved={() => {
            void refreshPushDraft();
          }}
          onDirtyChange={setExclusionsDirty}
          onDiscardReady={keepDiscardExclusions}
        />
      ) : null}

      {status.configured ? null : (
        <SyncSetupImportSection
          busy={busy}
          form={importForm}
          failure={failureAt("import")}
          onImport={() =>
            void run(() => api.importSyncSetup(importForm.request), {
              place: "import",
              apply: (next) => {
                adoptAndRefresh(next.status);
                importForm.reset();
                setNotice(t("sync.import.saved"));
              },
              failure: t("sync.import.failed"),
              // The shared wording for a wrong key speaks of the key saved on this machine; here it is the one just typed.
              explain: (code) => (code === "wrong_passphrase" ? t("sync.import.wrongKey") : ""),
            })
          }
        />
      )}

      {/* 書き出した設定を読み込んだあとは、手で入力する欄を出さない。同じ「同期の方向」が2つ並び、
          どちらを埋めるのか分からなくなる。［別の設定を選ぶ］で戻せる。 */}
      {!status.configured && importForm.document !== "" ? null : (
      <SyncSettingsSection
        status={status}
        busy={busy}
        form={form}
        checkFailure={failureAt("checkSetup")}
        completeFailure={failureAt("completeSetup")}
        keyOutcome={<>{failureAt("key")}{generated?.place === "keySection" ? generatedKeyNotice : null}</>}
        exportSection={(
          <SyncSetupExportSection
            busy={busy}
            exported={exported}
            failure={failureAt("export")}
            onExport={() =>
              void run(() => api.exportSyncSetup(), {
                place: "export",
                apply: setExported,
                failure: t("sync.export.failed"),
              })
            }
            onClose={() => setExported(null)}
          />
        )}
        onCheckSetup={() =>
          run(() => api.checkSyncSetup(form.setupInput), {
            place: "checkSetup",
            apply: form.acceptSetupCheck,
            failure: t("sync.configureFailed"),
          })
        }
        onCompleteSetup={async () => {
          const drafted = form.setupRequest();
          if (drafted === null) return;
          // 設定したあとは、編集を開いたときの方向ではなく今の方向で保存する。編集のあいだに［方向を変更］で
          // 変えた方向を、送る変更を確かめないまま戻さないためである。
          const request = status.configured ? { ...drafted, direction: status.direction } : drafted;
          await run(() => api.completeSyncSetup(request), {
            place: "completeSetup",
            createsKey: request.key === "",
            apply: (next) => {
              adoptAndRefresh(next.status);
              if (next.generatedKey === undefined) generatedKey.keepUncopied();
              else generatedKey.reveal(next.generatedKey, "page");
              form.finishSetup();
              // An export on the screen was sealed from the settings just replaced.
              setExported(null);
              setNotice(t("sync.setup.saved"));
            },
            failure: t("sync.configureFailed"),
          });
        }}
        onSaveKey={() => {
          const { chooseOwn, ownKey } = form;
          return run(
            () =>
              status.keyConfigured
                ? api.setSyncKey(
                    chooseOwn ? ownKey : undefined,
                    true,
                  )
                : api.setSyncKey(chooseOwn ? ownKey : undefined),
            {
              place: "key",
              createsKey: !chooseOwn,
              apply: (next) => {
                generatedKey.reveal(chooseOwn ? "" : next.key, "keySection");
                // An export on the screen was sealed with the key just replaced.
                setExported(null);
                form.setOwnKey("");
                form.setConfirmHistoryLoss(false);
                setNotice(t("sync.keySaved"));
                void reload();
              },
              failure: t("sync.keyFailed"),
            },
          );
        }}
      />
      )}

      {status.configured && status.direction !== "pull" ? (
        <SyncTransferCard
          status={status}
          busy={busy}
          pushDraft={pushDraft}
          pushDraftFailure={failureSharedWithAuto === null ? pushDraftFailure : null}
          restoredUnsent={holdsUnsentRestore({ lastOperation: status.lastOperation, bucket: lastRead(bucketState), history: lastRead(historyState) })}
          pushMessage={pushMessage}
          failure={failureAt("transfer")}
          onMessageChange={editPushMessage}
          onPush={() =>
            run(() => api.pushSnapshot(pushMessage.trim()), {
              place: "transfer",
              apply: (next) => adoptPush(next, "sync.pushed"),
              failure: t("sync.pushFailed"),
            })
          }
        />
      ) : null}

      {status.configured ? (
        <SyncDetailsSection
          status={status}
          locale={locale}
          busy={busy}
          bucketState={bucketState}
          bucketHistoryExpanded={bucketHistoryExpanded}
          onToggleBucketHistory={toggleBucketHistory}
          onRefreshBucket={() => void refreshBucket()}
          historyState={historyState}
          historyDiff={historyDiff}
          selectedHistoryKey={selectedHistoryKey}
          historyFailure={failureAt("history")}
          onRefreshHistory={() => void refreshHistory()}
          onSelectHistory={(key) => void selectHistory(key)}
          onPreviewHistory={(key) => previewWith(undefined, key)}
        />
      ) : null}

      {forcePushOpen ? (
        <SyncForcePushDialog
          busy={busy}
          error={error}
          errorCode={errorCode}
          keyConfigured={status.keyConfigured}
          message={pushMessage}
          t={t}
          onMessageChange={editPushMessage}
          onClose={() => setForcePushOpen(false)}
          onSubmit={() =>
            void run(() => api.forcePushSnapshot(pushMessage.trim()), {
              place: "overview",
              apply: (next) => {
                adoptPush(next, "sync.forcePushed");
                setForcePushOpen(false);
              },
              failure: t("sync.forceFailed"),
            })
          }
        />
      ) : null}

      {resultView !== null ? (
        <SyncResultCard view={resultView} />
      ) : status.lastOperation === undefined ? null : (
        <SyncResultCard
          view={{ kind: "previous", operation: status.lastOperation }}
        />
      )}

      {preview === null ? null : (
        <SyncPullPreviewDialog
          preview={preview}
          acceptRemoteHead={previewAcceptRemoteHead}
          acceptedRemovals={acceptedRemovals}
          busy={busy}
          error={error}
          errorCode={errorCode}
          direction={status.direction}
          t={t}
          onAcceptRemovals={pull.acceptRemovals}
          onClose={pull.close}
          onResolve={(choice) => previewWith(choice, previewHistoryKey)}
          onApply={() =>
            run(
              () =>
                api.pullSnapshot({
                  apply: true,
                  resolve,
                  historyKey: previewHistoryKey,
                  expected: preview,
                  ...(previewAcceptRemoteHead ? { acceptRemoteHead: true } : {}),
                }),
              {
                place: previewHistoryKey === undefined ? "overview" : "history",
                apply: (next) => {
                  pull.replace(next);
                  setResultView({ kind: "apply", result: next });
                  setNotice(t("sync.applied"));
                  void reload();
                },
                failure: t("sync.applyFailed"),
              },
            )
          }
        />
      )}
      {leaveDialog}
    </SyncPageFrame>
  );
}
