import { useEngineApis } from "../shell/engineApis";
import { useEffect, useState, type DragEvent } from "react";
import {
  useAgentForm,
  useOrganiser,
  usePassphraseForm,
  useRelocateForm,
  useStoredPassphraseForm,
} from "./forms";
import { useKeyPassphrases } from "./useKeyPassphrases";
import { useKeyOperation } from "./useKeyOperation";
import { type KeySecretsApi } from "./secretsApi";
import { KeyTable, type KeyRowActions } from "./KeyTable";
import {
  AgentForm,
  PassphraseForm,
  RelocateForm,
  RelocateResult,
  StoredPassphrasePanel,
} from "./KeyForms";
import { AgentSection } from "./AgentSection";
import { useEngineOS } from "../about/useEngineOS";
import { runsInAndroidApp } from "../android/native";
import { aboutApi, type AboutApi } from "../api/about";
import type { ConfigApi, Overview } from "../api/config";
import { KeyTrashConfirmation } from "./KeyTrashConfirmation";
import { KeyTrashTable } from "./KeyTrashTable";
import { KeyGenerationSection } from "./KeyGenerationSection";
import { useTranslate } from "../i18n/context";
import { Button } from "../ui/surface";
import { Icon } from "../ui/icons";
import { PageHeader, PageSection, PageSectionFrame, PageStateFrame, SummaryStat, SummaryStats } from "../ui/page";
import { StartTiles } from "../ui/StartTiles";
import { PanelState } from "../ui/PanelState";
import { type KeyItem, type KeysApi, type RelocateKeyResponse } from "./api";
import type {
  GeneratedPrivateKeyHandoff,
  GeneratedPublicKeyHandoff,
} from "./workflow";
import { FolderPane } from "./FolderPane";
import type { InspectorContent } from "../ui/Inspector";
import { useCurrentTime } from "../ui/useCurrentTime";
import { usePendingAction } from "../ui/usePendingAction";
import { KeyInspector } from "./KeyInspector";
import {
  folderRows,
  groupOfKeyPath,
  itemsInFolder,
  keyItemGroups,
  moveInto,
  openFolderOf,
  relocateStem,
  shownItems,
  type MoveTarget,
} from "./organizer";
import { searchKeyItems } from "./keySearch";
import { useKeyInventory } from "./useKeyInventory";
import { useKeyTrash } from "./useKeyTrash";
import { useGroupFromFolder } from "./useGroupFromFolder";
import { createKeyPassphraseActions } from "./keyPassphraseActions";
import { KeyRowPanel, type KeyRowPanelState } from "./KeyRowPanel";
import { ChosenKeysBar, KeyMoveOutcomeNotice } from "./KeyMoveControls";
import { KeyListToolbar } from "./KeyListToolbar";
import { nameProblemMessage } from "../ui/nameProblemMessage";
import { KeyOperationFailure } from "./KeyOperationFailure";
import { relocationRefusalMessages } from "./keyRefusals";
import { KeyInventoryProblems } from "./KeyInventoryProblems";


type KeysScreenProps = {
  api?: KeysApi;
  onInspector?: (content: InspectorContent) => void;
  // onShowInspector opens the details pane, when a key is chosen from the table.
  onShowInspector?: () => void;
  groups?: string[];
  secrets?: KeySecretsApi;
  config?: Pick<ConfigApi, "overview" | "save">;
  // onOverviewRead は、フォルダをグループにしたあとに読み直した設定を渡す。groups は、その設定から作り直して渡す。
  onOverviewRead?: (overview: Overview) => void;
  onAssignGeneratedKey?: (key: GeneratedPrivateKeyHandoff) => void;
  onInstallGeneratedKey?: (key: GeneratedPublicKeyHandoff) => void;
  // about tells which system the engine runs on, for the ssh-agent advice.
  about?: AboutApi;
  onOpenSync?: () => void;
};

// Certificate expiry is shown to the minute, so the clock only needs to move
// once a minute for an expiring certificate to be marked while the screen is open.
const certificateClockRefreshMs = 60_000;

export function KeysScreen({
  onOpenSync,
  onInspector,
  onShowInspector,
  api: apiOverride,
  groups = [],
  secrets: secretsOverride,
  config: configOverride,
  onOverviewRead,
  onAssignGeneratedKey,
  onInstallGeneratedKey,
  about = aboutApi,
}: KeysScreenProps) {
  const t = useTranslate();
  const engineApis = useEngineApis();
  const api = apiOverride ?? engineApis.keys;
  const secrets = secretsOverride ?? engineApis.secrets;
  const config = configOverride ?? engineApis.config;
  const engineOS = useEngineOS({ runTarget: engineApis.runTarget, about });
  const [rowPanel, setRowPanel] = useState<KeyRowPanelState | null>(null);
  // The form to create a key, opened from the heading's button.
  const [creating, setCreating] = useState(false);
  const storedPhrases = useKeyPassphrases(secrets);
  const { load: loadPhrases } = storedPhrases;
  const passphraseForm = usePassphraseForm();
  const { setChangingPassphrase, close: closePassphraseForm } = passphraseForm;
  const agentForm = useAgentForm(storedPhrases);
  const { setRegistering, close: closeAgentForm } = agentForm;
  const storedPassphraseForm = useStoredPassphraseForm(storedPhrases);
  const { setManagingPassphrase, close: closeStoredPassphraseForm } = storedPassphraseForm;
  const [relocated, setRelocated] = useState<RelocateKeyResponse | null>(null);
  const relocateForm = useRelocateForm();
  const {
    setRelocating,
    newName,
    setNewName,
    newGroup,
    setNewGroup,
    setNameProblem,
    close: closeRelocateForm,
  } = relocateForm;
  const { failure, fail, clearFailure, run: runKeyOperation } = useKeyOperation();
  const {
    folder,
    setFolder,
    chosen,
    setChosen,
    dragged,
    setDragged,
    moveOutcome,
    setMoveOutcome,
    moveTarget,
    setMoveTarget,
    listFilter,
    setListFilter,
    keyQuery,
    setKeyQuery,
    selectedKey,
    setSelectedKey,
  } = useOrganiser();

  const { state, inventory, trash, variants, load: loadKeys, refresh } = useKeyInventory({ api, fail });
  const {
    changePassphrase,
    registerWithAgent,
    removeFromAgent,
    assignPhrase,
    storeAndAssignPhrase,
    unassignPhrase,
  } = createKeyPassphraseActions({
    api,
    refresh,
    runKeyOperation,
    clearFailure,
    storedPhrases,
    passphraseForm,
    agentForm,
    storedPassphraseForm,
  });
  const bulkMove = usePendingAction<"move">();
  const moving = bulkMove.running !== null;
  const { pendingTrash, setPendingTrash, cancelTrash, trashMembers, moveToTrash, restoringEntry, restore, purge } = useKeyTrash({
    api,
    inventory,
    refresh,
    runKeyOperation,
    clearFailure,
  });

  const groupFromFolder = useGroupFromFolder({ config, refreshKeys: refresh, onOverviewRead });

  const now = useCurrentTime(certificateClockRefreshMs);

  // Only one panel opens under the rows at a time: a form, or a key's text.
  function closeAllForms() {
    clearFailure();
    closePassphraseForm();
    closeAgentForm();
    closeStoredPassphraseForm();
    closeRelocateForm();
    // 移動のフォームを開いているあいだの relocated は、そのフォームで移動できなかった理由である。残すと、フォームを
    // 閉じたあとのページに出る。
    if (relocateForm.relocating !== null) setRelocated(null);
    setRowPanel(null);
  }

  const rowActions: KeyRowActions = {
    onSelect: (item) => {
      setSelectedKey(item.id);
      onShowInspector?.();
    },
    onToggleChosen: (item, picked) => {
      const next = new Set(chosen);
      if (picked) next.add(item.id);
      else next.delete(item.id);
      setChosen(next);
    },
    onBeginDrag: beginDrag,
    onEndDrag: () => setDragged(null),
    onReveal: (item) => {
      closeAllForms();
      setRowPanel({ kind: "reveal", item });
    },
    onShowPublicKey: (item) => void showPublicKey(item),
    onManageStoredPassphrase: (item) => {
      closeAllForms();
      setManagingPassphrase(item);
      void loadPhrases();
    },
    onAddToAgent: (item) => {
      closeAllForms();
      setRegistering(item);
      if (item.encrypted) void loadPhrases();
    },
    onRemoveFromAgent: (item) => {
      closeAllForms();
      void removeFromAgent(item.id);
    },
    onChangePassphrase: (item) => {
      closeAllForms();
      setChangingPassphrase(item);
    },
    onRelocate: (item) => {
      closeAllForms();
      setRelocated(null);
      setNewName(relocateStem(item));
      setNewGroup(groupOfKeyPath(item.relativePath));
      setRelocating(item);
    },
    onMoveToTrash: (item) => {
      closeAllForms();
      clearFailure();
      setPendingTrash(item);
    },
  };

  useEffect(() => {
    if (onInspector === undefined) return;
    const item = inventory?.items.find(
      (candidate) => candidate.id === selectedKey,
    );
    if (item === undefined) {
      onInspector(null);
      return;
    }
    const related = keyItemGroups(inventory?.items ?? []).find((group) => group.primary.id === item.id)?.related ?? [];
    onInspector({
      label: t("keys.inspectorLabel"),
      attention: item.permissionRisk,
      body: <KeyInspector item={item} related={related} now={now} />,
    });
  }, [selectedKey, inventory, onInspector, t, now]);

  async function showPublicKey(item: KeyItem) {
    closeAllForms();
    await runKeyOperation(async () => {
      const response = await api.publicKey(item.id);
      setRowPanel({
        kind: "publicKey",
        item,
        relativePath: response.relativePath,
        text: response.publicKey.trimEnd(),
      });
    }, "keys.publicKeyFailed");
  }

  // 移せなかった鍵は、失敗の通知ではなく moveOutcome が1件ずつ示す。
  async function moveKeys(keyIds: ReadonlySet<string>, target: MoveTarget) {
    if (inventory === null) return;
    const items = inventory.items.filter((item) => keyIds.has(item.id));
    if (items.length === 0) return;
    await runKeyOperation(async () => {
      const outcome = await moveInto(
        (keyId, change) => api.relocate(keyId, change),
        items,
        target,
      );
      setMoveOutcome(outcome);
      setChosen(new Set());
      await refresh();
    }, "keys.relocateFailed");
  }

  // startMove は、前の移動が終わるまで次を始めない。移動の済んだ鍵は id が変わっているので、続けて押された2回目は
  // 断られ、その結果が、成功した1回目の結果の代わりに表示される。
  function startMove(keyIds: ReadonlySet<string>, target: MoveTarget) {
    void bulkMove.start("move", () => moveKeys(keyIds, target));
  }

  function beginDrag(event: DragEvent<HTMLSpanElement>, item: KeyItem) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", item.relativePath);
    // 選んでいない行をドラッグしても、選択は変えない。選ぶと一覧の上に ChosenKeysBar が出て行が動き、Chromium が
    // ドラッグを取り消す。
    setDragged(chosen.has(item.id) ? chosen : new Set([item.id]));
  }

  async function submitRelocation(item: KeyItem) {
    setRelocated(null);
    clearFailure();
    // 名前を変えないときは送らないので、確かめない。sshcで作った鍵でなければ、規則に合わない名前のこともある。
    const keepsName = newName === relocateStem(item);
    const nameProblem = keepsName ? "" : nameProblemMessage(t, "keyFile", newName);
    setNameProblem(nameProblem);
    if (nameProblem !== "") return;
    await runKeyOperation(async () => {
      const currentGroup = groupOfKeyPath(item.relativePath);
      const response = await api.relocate(item.id, {
        ...(keepsName ? {} : { newName }),
        ...(newGroup === currentGroup ? {} : { group: newGroup }),
      });
      setRelocated(response);
      if (response.blockers.length > 0) return;
      closeRelocateForm();
      await refresh();
    }, "keys.relocateFailed", { reasons: relocationRefusalMessages });
  }

  if (state === "loading") {
    return (
      <PageStateFrame title={t("keys.heading")}>
        <PanelState tone="loading" title={t("keys.reading")} />
      </PageStateFrame>
    );
  }
  if (state === "error" || inventory === null || trash === null) {
    return (
      <PageStateFrame title={t("keys.heading")}>
        <PanelState
          tone="failed"
          title={t("keys.unreadable")}
          action={<Button onClick={() => void loadKeys()}>{t("shell.bootstrapRetry")}</Button>}
        />
      </PageStateFrame>
    );
  }

  const searching = keyQuery.trim() !== "";
  const shown = shownItems(inventory.items, listFilter);
  // The other files in ~/.ssh have pages of their own (SSH Config, Known Hosts), and a key in the trash can still
  // be restored from the list, so what counts as nothing here is no key anywhere.
  const noKeys = shownItems(inventory.items, "keys").length === 0 && trash.entries.length === 0;
  const rows = folderRows(shown, groups, trash.entries.length);
  const openFolder = openFolderOf(rows, folder);
  const visibleItems = searchKeyItems(itemsInFolder(shown, openFolder), keyQuery);
  const keyAttention =
    inventory.unreadable.length +
    inventory.unresolvedReferences.length +
    inventory.items.filter((item) => item.permissionRisk).length;
  const formItem =
    passphraseForm.changingPassphrase ??
    agentForm.registering ??
    storedPassphraseForm.managingPassphrase ??
    relocateForm.relocating;
  const panelItem = rowPanel?.item ?? formItem;
  // A public key or certificate read from its private key's menu opens under that key's row, since it has
  // no row of its own unless a search lists it.
  const primaryOfRelated = new Map(
    keyItemGroups(visibleItems).flatMap((group) => group.related.map((item) => [item.id, group.primary.id] as const)),
  );
  const panelRow = panelItem === null ? "" : searching ? panelItem.id : primaryOfRelated.get(panelItem.id) ?? panelItem.id;
  // Each form draws nothing unless it is the one open, so the panel holds just that one.
  const inlineKeyPanel = panelItem === null ? null : {
    itemId: panelRow,
    content: (
      <>
        {rowPanel === null ? null : <KeyRowPanel panel={rowPanel} api={api} onClose={() => setRowPanel(null)} />}
        <StoredPassphrasePanel
          form={storedPassphraseForm}
          storedPhrases={storedPhrases}
          failure={failure}
          onAssign={(item) => void assignPhrase(item)}
          onUnassign={(item) => void unassignPhrase(item)}
          onStoreAndAssign={storeAndAssignPhrase}
          onCancel={closeAllForms}
        />
        <AgentForm
          form={agentForm}
          storedPhrases={storedPhrases}
          failure={failure}
          onSubmit={registerWithAgent}
          onCancel={closeAllForms}
          onAssignPhrase={(item) => void assignPhrase(item)}
        />
        <RelocateForm form={relocateForm} groups={groups} failure={failure} onSubmit={submitRelocation} onCancel={closeAllForms} />
        {/* A refused move keeps its form open, with the reasons under it. */}
        {relocateForm.relocating === null ? null : <RelocateResult result={relocated} onClose={() => setRelocated(null)} />}
        <PassphraseForm form={passphraseForm} failure={failure} onSubmit={changePassphrase} onCancel={closeAllForms} />
      </>
    ),
  };

  return (
    <section className="flex flex-col gap-[22px] [&_button]:min-h-10 sm:[&_button]:min-h-0">
      <PageHeader
        title={t("keys.heading")}
        actions={
          // The form to create a key opens above the list only when asked for, as the Vault pages add an item.
          <Button
            kind="primary"
            aria-expanded={creating}
            aria-controls="create-key-heading"
            onClick={() => setCreating((open) => !open)}
            className="inline-flex min-h-11 items-center gap-1.5 md:min-h-0"
          >
            <Icon name="plus" className="size-4" />
            {t("keys.createHeading")}
          </Button>
        }
      />
      {noKeys ? null : (
        <SummaryStats>
          <SummaryStat label={t("keys.metricFiles")} value={inventory.items.length} />
          <SummaryStat label={t("keys.metricPrivate")} value={inventory.items.filter((item) => item.kind === "private_key").length} />
          {keyAttention === 0 ? null : <SummaryStat label={t("keys.metricAttention")} value={keyAttention} attention />}
        </SummaryStats>
      )}
      {/* 行の下に開いたフォームの失敗はそのフォームの中に、ゴミ箱へ移動できなかった理由は確認のダイアログの中に出す。 */}
      {failure !== "" && formItem === null && pendingTrash === null && <KeyOperationFailure failure={failure} />}

      {creating ? (
        <KeyGenerationSection
          api={api}
          variants={variants}
          groups={groups}
          onGenerated={refresh}
          onAssignGeneratedKey={onAssignGeneratedKey}
          onInstallGeneratedKey={onInstallGeneratedKey}
          onClose={() => setCreating(false)}
        />
      ) : null}

      {chosen.size === 0 ? null : (
        <ChosenKeysBar
          count={chosen.size}
          groups={groups}
          target={moveTarget}
          moving={moving}
          onTargetChange={setMoveTarget}
          onMove={(target) => startMove(chosen, target)}
          onClear={() => setChosen(new Set())}
        />
      )}
      {moveOutcome === null ? null : <KeyMoveOutcomeNotice outcome={moveOutcome} />}
      {relocateForm.relocating === null ? <RelocateResult result={relocated} onClose={() => setRelocated(null)} /> : null}

      {noKeys ? (
        creating ? null : (
          <PageSectionFrame>
            <StartTiles
              heading={t("keys.emptyHeading")}
              inPage
              tiles={[
                { icon: "keys", title: t("keys.createHeading"), note: t("keys.createNote"), primary: true, onSelect: () => setCreating(true) },
                { icon: "sync", title: t("start.receiveSync"), note: t("start.receiveSyncNote"), onSelect: () => onOpenSync?.() },
              ]}
            />
          </PageSectionFrame>
        )
      ) : <PageSection
        heading={t("keys.listHeading")}
        meta="~/.ssh"
        actions={openFolder.kind === "trash" ? undefined : (
          <KeyListToolbar
            listFilter={listFilter}
            onListFilterChange={setListFilter}
            query={keyQuery}
            onQueryChange={setKeyQuery}
          />
        )}
      >
        {/* keylist decides whether the groups fit beside the table; keytable whether the table has room for
            its columns (KeyTable, KeyTrashTable). */}
        <div className="@container/keylist">
          <div className="flex flex-col gap-3 @3xl/keylist:flex-row @3xl/keylist:items-start @3xl/keylist:gap-5">
            <FolderPane
              rows={rows}
              selected={openFolder}
              dragging={dragged !== null && !moving}
              onSelect={(next) => {
                // 開いたフォームの行は次のフォルダには無いことがある。開いたままにすると、その画面の操作の失敗が、
                // 見えないフォームの中に出る。
                closeAllForms();
                setFolder(next);
                setMoveOutcome(null);
              }}
              onDropInto={(target) => {
                if (dragged !== null) startMove(dragged, target);
              }}
              groupNames={groups}
              groupFromFolder={groupFromFolder}
              groupCreationDisabled={moving}
            />
            <div className="@container/keytable min-w-0 grow">
              {openFolder.kind === "trash" ? (
                <KeyTrashTable trash={trash} restoringEntry={restoringEntry} onRestore={restore} onPurge={purge} />
              ) : (
                <KeyTable
                  items={visibleItems}
                  inventory={inventory}
                  chosen={chosen}
                  selected={selectedKey}
                  now={now}
                  revealRelated={searching}
                  inlinePanel={inlineKeyPanel}
                  actions={rowActions}
                />
              )}
            </div>
          </div>
        </div>
      </PageSection>}

      <KeyTrashConfirmation
        item={pendingTrash}
        members={trashMembers}
        error={failure}
        onConfirm={moveToTrash}
        onCancel={cancelTrash}
      />

      <KeyInventoryProblems inventory={inventory} />

      {runsInAndroidApp() ? null : <AgentSection inventory={inventory} engineOS={engineOS} />}
    </section>
  );
}
