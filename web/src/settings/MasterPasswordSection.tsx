import { PasswordlessSwitch } from "../secrets/PasswordlessSwitch";
import { useCallback, useState } from "react";
import { MoreDetails } from "../ui/MoreDetails";
import { failureCode } from "../api/client";
import { storageFailureCodes } from "../api/storageFailures";
import type { PasswordVaultStatus, VaultApi } from "../api/vault";
import { useTranslate } from "../i18n/context";
import { FieldRow } from "../ui/FieldRow";
import { PasswordInput } from "../ui/PasswordField";
import { Button, Notice } from "../ui/surface";
import { ActionArea } from "../ui/ActionArea";
import { withStorageReason } from "../ui/storageFailureMessage";
import { PageSection } from "../ui/page";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { useLoad } from "../ui/useLoad";
import { useSettingScopeLabel } from "./SettingScopeTag";
import { isAcceptedButShort, meetsMasterPasswordMinimum } from "../secrets/masterPasswordLength";
import { newMasterPasswordProblems } from "../secrets/newMasterPasswordProblems";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

// isVaultWriteFailure は、エンジンが Vault を保存できずに断ったことを表す code かを返す。
function isVaultWriteFailure(code: string): boolean {
  return code === "vault_write_failed" || storageFailureCodes("vault").includes(code);
}

export type MasterPasswordApi = Pick<VaultApi, "passwordVault" | "changeMasterPassword">;

type MasterDraft = { current: string; next: string; confirm: string; withoutPassword: boolean };
const emptyDraft: MasterDraft = { current: "", next: "", confirm: "", withoutPassword: false };

// Changing (or removing) the master password that seals the vault. It belongs to this machine's vault, not to the
// preset being edited, so it says so beside its heading.
export function MasterPasswordSection({ api, onVaultChanged }: {
  api: MasterPasswordApi;
  onVaultChanged?: ((status: PasswordVaultStatus) => void) | undefined;
}) {
  const t = useTranslate();
  const scopeLabel = useSettingScopeLabel();
  const loadVault = useCallback(() => api.passwordVault(), [api]);
  const vaultLoad = useLoad(loadVault);
  // The vault a change reported, which is newer than the one read when the page opened.
  const [changedVault, setChangedVault] = useState<PasswordVaultStatus | null>(null);
  const vault = changedVault ?? (vaultLoad.state === "loaded" ? vaultLoad.value : null);
  // null until the vault has said whether it has a password at all.
  const passwordless = vault === null ? null : vault.passwordless ?? false;
  const minPassphraseLength = vault?.minPassphraseLength;
  const [draft, setDraft] = useState<MasterDraft>(emptyDraft);
  useInputLostOnLock([draft.current, draft.next, draft.confirm].some((value) => value !== ""));
  const save = useAsyncOperation();

  function edit(patch: Partial<MasterDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function describeChangeFailure(code: string): string {
    switch (code) {
      case "wrong_passphrase":
        return t("secrets.wrongCurrent");
      case "vault_backups_too_many":
        return t("lock.tooManyBackups");
      default:
        // 変わっていないと言えるのは、保存できなかったとエンジンが答えたときだけである。エンジンは全部を元に戻してから
        // 断る。答えが届かなかったときは、変更し終えていることもある。
        return withStorageReason(t, t(isVaultWriteFailure(code) ? "secrets.changeRefused" : "secrets.changeFailed"), code);
    }
  }

  // Only a change that landed empties the fields. A refused one keeps all three
  // so that a mistyped current password is fixed without retyping the new one
  // twice, as the lock screen and the VPN profile form do.
  async function submit() {
    const { current, next, withoutPassword } = draft;
    const changed = await save.run(async () => {
      const result = await api.changeMasterPassword(passwordless ? "" : current, withoutPassword ? "" : next);
      setChangedVault(result.vault);
      onVaultChanged?.(result.vault);
    }, { describe: (error) => describeChangeFailure(failureCode(error)) });
    if (changed) setDraft((state) => ({ ...emptyDraft, withoutPassword: state.withoutPassword }));
  }

  function masterPasswordStatus() {
    if (save.error !== "") return <Notice tone="danger">{save.error}</Notice>;
    if (vaultLoad.state === "failed" && changedVault === null) return <Notice tone="danger">{t("secrets.failed")}</Notice>;
    return save.saved ? <Notice tone="success">{t("secrets.changedMasterLocally")}</Notice> : undefined;
  }

  const strong = meetsMasterPasswordMinimum(draft.next, minPassphraseLength) && draft.next === draft.confirm;
  const problems = newMasterPasswordProblems(t, { password: draft.next, confirmation: draft.confirm, minimum: minPassphraseLength });
  const canChange = passwordless !== null && (draft.withoutPassword || strong);
  return (
    <PageSection heading={t("secrets.changeHeading")} meta={scopeLabel("thisMachine")} hint={t("secrets.changeNote")}>
      <div>
        <MoreDetails className="mb-4 mt-1">{t("secrets.changeNoteMore")}</MoreDetails>
        <PasswordlessSwitch checked={draft.withoutPassword} onChange={(checked) => edit({ withoutPassword: checked })} />
        <div className="mt-3">
          {passwordless === false ? (
            <FieldRow label={t("secrets.currentMaster")} interactiveChildren>
              <PasswordInput
                label={t("secrets.currentMaster")}
                value={draft.current}
                onChange={(value) => edit({ current: value })}
                disabled={save.busy}
              />
            </FieldRow>
          ) : null}
          {draft.withoutPassword ? null : <>
            <FieldRow label={t("secrets.newMaster")} error={problems.password} interactiveChildren>
              <PasswordInput
                label={t("secrets.newMaster")}
                value={draft.next}
                onChange={(value) => edit({ next: value })}
                disabled={save.busy}
              />
            </FieldRow>
            <FieldRow label={t("secrets.confirmMaster")} error={problems.confirmation} interactiveChildren>
              <PasswordInput
                label={t("secrets.confirmMaster")}
                value={draft.confirm}
                onChange={(value) => edit({ confirm: value })}
                disabled={save.busy}
              />
            </FieldRow>
          </>}
        </div>
        {!draft.withoutPassword && isAcceptedButShort(draft.next, minPassphraseLength) ? <p className="mt-3 text-sm text-ink-muted">{t("lock.shortPasswordHint")}</p> : null}
        <ActionArea start={masterPasswordStatus()}
        >
          <Button kind="primary" busy={save.busy} busyLabel={t("busy.changing")} disabled={!canChange} onClick={() => void submit()}>
            {t("secrets.change")}
          </Button>
        </ActionArea>
      </div>
    </PageSection>
  );
}
