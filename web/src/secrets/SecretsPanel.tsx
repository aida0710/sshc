import { useEngineApis } from "../shell/engineApis";
import { LockScreen } from "./LockScreen";
import { useCallback, useEffect, useState } from "react";
import { failureCode } from "../api/client";
import type { CredentialList, CredentialKind, CredentialsApi } from "../api/credentials";
import type { PasswordVaultStatus, VaultApi } from "../api/vault";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { withStorageReason } from "../ui/storageFailureMessage";
import { Button, Notice } from "../ui/surface";
import { PageHeader, PageStateFrame, phoneCardFrame } from "../ui/page";
import { EmptyState } from "../ui/EmptyState";
import { Icon } from "../ui/icons";
import { PanelState } from "../ui/PanelState";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { DiscardDraftDialog } from "../ui/DiscardDraftDialog";
import { useToast } from "../ui/useToast";
import { useDraftDiscardConfirmation } from "../routing/useDraftDiscardConfirmation";
import type { NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { CredentialAddPanel } from "./CredentialAddPanel";
import { CredentialEditPanel } from "./CredentialEditPanel";
import { credentialFailure } from "./credentialFailure";
import { CredentialRow, plainColumns, totpColumns, type RowPanel } from "./CredentialRow";
import { credentialRows, type CredentialRow as Row } from "./credentialRows";

// The secrets screen edits credentials, and opens, locks and re-keys the
// vault that holds them.
export type SecretsApi = CredentialsApi & VaultApi;

const mobileTouchTargets = "[&_button]:min-h-10 md:[&_button]:min-h-0";

// A deletion the user has asked for but not yet confirmed. The dialog names
// the credential; confirming runs the call that removes it.
type PendingDeletion = { name: string; perform: () => Promise<unknown> };

type SecretsPanelProps = {
  kind: CredentialKind;
  api?: SecretsApi;
  onLock?: () => void;
  // Used to ask before leaving while a credential has unsaved changes.
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation?: ((url: string, options?: NavigateLocationOptions) => void) | undefined;
};

// Each kind has a page of its own. title is the same English name as in Menu and the top bar; heading names
// the list for screen readers; assignmentColumn heads the column that says where each one is used.
// empty と add は、何も保存していないときの見出しと、追加のボタンの名前である。
const pages: Record<CredentialKind, { title: MessageKey; heading: MessageKey; assignmentColumn: MessageKey; empty: MessageKey; add: MessageKey }> = {
  password: {
    title: "section.passwords", heading: "secrets.passwordsHeading", assignmentColumn: "secrets.assignedHosts",
    empty: "secrets.noPasswords", add: "secrets.addPassword",
  },
  key_passphrase: {
    title: "section.keyPassphrases", heading: "secrets.passphrasesHeading", assignmentColumn: "secrets.colKeysAndHosts",
    empty: "secrets.noPassphrases", add: "secrets.addPassphrase",
  },
  totp: {
    title: "section.otp", heading: "secrets.totpHeading", assignmentColumn: "secrets.assignedHosts",
    empty: "secrets.noTOTP", add: "secrets.addTOTP",
  },
};

function emptyCredentialList(): CredentialList {
  return {
    credentials: [],
    dedicatedKeyPassphrases: [],
    keyHostUsageComplete: true,
  };
}

// SecretsPanel is one Vault page: the saved credentials of one kind, one row each, with ［＋ 追加］ opening the
// form above the list and each row's menu opening what it needs under the row.
export function SecretsPanel({
  kind,
  api: apiOverride,
  onLock,
  onNavigationBlockerChange,
  onNavigateLocation,
}: SecretsPanelProps) {
  const t = useTranslate();
  const showToast = useToast();
  const engineApis = useEngineApis();
  const api = apiOverride ?? engineApis.secrets;
  const compact = useMediaQuery(mobileViewportQuery);
  const [status, setStatus] = useState<PasswordVaultStatus | null>(null);
  const [credentialList, setCredentialList] =
    useState<CredentialList>(emptyCredentialList);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [openPanel, setOpenPanel] = useState<{ rowId: string; panel: RowPanel } | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<PendingDeletion | null>(null);
  // savedCounts は、行の id ごとの、編集を保存した回数である。行の key に足して、保存のたびに行を作り直す。名前を
  // 変えずにシークレットだけを変えたワンタイムパスワードの行は、作り直さないと、前のシークレットのコードを期限まで
  // 出し続ける。
  const [savedCounts, setSavedCounts] = useState<Readonly<Record<string, number>>>({});
  // editDirty is whether the open edit panel has changes not saved yet; opening another or leaving drops them.
  const [editDirty, setEditDirty] = useState(false);
  const draftDiscard = useDraftDiscardConfirmation({
    dirty: editDirty,
    discard: () => setOpenPanel(null),
    onNavigationBlockerChange,
    onNavigateLocation,
  });

  const reload = useCallback(async () => {
    try {
      const vault = await api.passwordVault();
      setStatus(vault);
      setCredentialList(vault.unlocked ? await api.credentials() : emptyCredentialList());
      setError("");
    } catch (caught) {
      setError(withStorageReason(t, t("secrets.failed"), failureCode(caught)));
    }
  }, [api, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function run(action: () => Promise<unknown>, fallback: MessageKey): Promise<boolean> {
    try {
      await action();
      await reload();
      return true;
    } catch (caught) {
      setError(credentialFailure(t, caught, fallback));
      return false;
    }
  }

  if (status === null) {
    return (
      <PageStateFrame title={t(pages[kind].title)}>
        {error === "" ? (
          <PanelState tone="loading" title={t("secrets.loading")} />
        ) : (
          <PanelState tone="failed" title={error} action={<Button onClick={() => void reload()}>{t("shell.bootstrapRetry")}</Button>} />
        )}
      </PageStateFrame>
    );
  }

  if (!status.unlocked) {
    return <LockScreen exists={status.exists} passwordless={status.passwordless ?? false} minPassphraseLength={status.minPassphraseLength} api={api} onOpen={() => void reload()} />;
  }

  const page = pages[kind];
  const rows = credentialRows(credentialList, kind);
  const columns = kind === "totp" ? totpColumns : plainColumns;

  function lockVault() {
    void api.lockVault().then((next) => {
      setStatus(next);
      if (!next.unlocked) onLock?.();
    }).catch(() => setError(t("secrets.failed")));
  }

  // 保存の API は、同じ名前があれば値を置き換える。［追加］で前の値を失わせないよう、送る前に断る。画面の一覧には、
  // 開いたあとにほかのブラウザや CLI で追加された名前が無いので、読み直した一覧で確かめる。
  async function storeNewCredential(name: string, secret: string): Promise<boolean> {
    try {
      const latest = await api.credentials();
      setCredentialList(latest);
      if (latest.credentials.some((credential) => credential.kind === kind && credential.name === name)) {
        setError(t("secrets.nameExists"));
        return false;
      }
    } catch (caught) {
      setError(credentialFailure(t, caught, "secrets.storeFailed"));
      return false;
    }
    const stored = await run(() => api.storeCredential(kind, name, secret), "secrets.storeFailed");
    if (stored) setAdding(false);
    return stored;
  }

  function deletionOf(row: Row): PendingDeletion {
    return row.source === "named"
      ? { name: row.name, perform: () => api.deleteCredential(kind, row.name) }
      : { name: row.name, perform: () => api.unassignCredential("key_passphrase", row.passphrase.key) };
  }

  return (
    <div className={`flex flex-col gap-[22px] ${mobileTouchTargets}`}>
      <PageHeader
        title={t(page.title)}
        meta={t("secrets.count", { count: rows.length })}
        actions={
          <>
            {status.passwordless ? null : compact ? (
              <Button aria-label={t("secrets.lock")} title={t("secrets.lock")} onClick={lockVault} className="inline-flex items-center justify-center px-2.5">
                <Icon name="secrets" className="size-4" />
              </Button>
            ) : (
              <Button onClick={lockVault} className="inline-flex items-center gap-1.5">
                <Icon name="secrets" className="size-4" />
                {t("secrets.lock")}
              </Button>
            )}
            <Button kind="primary" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5">
              <Icon name="plus" className="size-4" />
              {t("secrets.add")}
            </Button>
          </>
        }
      />
      {error === "" ? null : <Notice tone="danger">{error}</Notice>}
      {kind === "key_passphrase" && !credentialList.keyHostUsageComplete ? (
        <Notice>{t("secrets.keyHostUsageIncomplete")}</Notice>
      ) : null}

      <div>
        {adding ? (
          <CredentialAddPanel
            kind={kind}
            onCancel={() => setAdding(false)}
            onStore={storeNewCredential}
          />
        ) : null}
        {rows.length === 0 ? (adding || error !== "" ? null : (
          <EmptyState
            icon="secrets"
            title={t(page.empty)}
            action={(
              <Button kind="primary" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5">
                <Icon name="plus" className="size-4" />
                {t(page.add)}
              </Button>
            )}
          />
        )) : (
          <section aria-label={t(page.heading)} className={compact ? `${phoneCardFrame} pl-3.5 pr-1.5` : ""}>
            <div aria-hidden="true" className={`hidden gap-x-3 border-b border-line pb-2 text-xs text-ink-faint @2xl:grid ${columns}`}>
              <span>{t("secrets.colName")}</span>
              <span>{t(page.assignmentColumn)}</span>
              {kind === "totp" ? <span>{t("secrets.colCode")}</span> : null}
            </div>
            <ul>
              {rows.map((row) => {
                const panel = openPanel?.rowId === row.id ? openPanel.panel : null;
                return (
                  <CredentialRow
                    key={`${row.id}:${savedCounts[row.id] ?? 0}`}
                    row={row}
                    keyHostUsageComplete={credentialList.keyHostUsageComplete}
                    panel={panel}
                    api={api}
                    editPanel={panel === "edit" ? (
                      <CredentialEditPanel
                        kind={kind}
                        name={row.name}
                        api={api}
                        onSaved={(list) => {
                          setCredentialList(list);
                          setSavedCounts((current) => ({ ...current, [row.id]: (current[row.id] ?? 0) + 1 }));
                          setError("");
                          setOpenPanel(null);
                          showToast(t("draft.saved"), { tone: "success" });
                        }}
                        onClose={() => draftDiscard.confirmBefore(() => setOpenPanel(null))}
                        onDirtyChange={setEditDirty}
                      />
                    ) : null}
                    actions={{
                      onOpenPanel: (next) => draftDiscard.confirmBefore(() => setOpenPanel(next === null ? null : { rowId: row.id, panel: next })),
                      onDelete: () => setPendingDeletion(deletionOf(row)),
                      onUnassignTOTP: (host) => void run(() => api.unassignCredential("totp", host), "secrets.unassignTOTPFailed"),
                    }}
                  />
                );
              })}
            </ul>
          </section>
        )}
        {kind === "totp" && rows.length > 0 ? (
          <p className="mt-3 text-xs leading-[18px] text-ink-faint">{t("secrets.totpCopyHint")}{t("secrets.totpAssignInConnection")}</p>
        ) : null}
      </div>

      {draftDiscard.confirming ? (
        <DiscardDraftDialog id="credential-draft-discard-heading" onConfirm={draftDiscard.confirmDiscard} onCancel={draftDiscard.keepEditing} />
      ) : null}
      {pendingDeletion === null ? null : (
        <ConfirmDialog
          id="secrets-delete-heading"
          heading={t("secrets.deleteHeading", { name: pendingDeletion.name })}
          body={<p className="text-sm text-ink-muted">{t("secrets.deleteBody")}</p>}
          confirmLabel={t("secrets.confirmDelete")}
          busyLabel={null}
          cancelLabel={t("secrets.deleteCancel")}
          onCancel={() => setPendingDeletion(null)}
          onConfirm={() => {
            setPendingDeletion(null);
            setOpenPanel(null);
            void run(pendingDeletion.perform, "secrets.deleteFailed");
          }}
        />
      )}
    </div>
  );
}
