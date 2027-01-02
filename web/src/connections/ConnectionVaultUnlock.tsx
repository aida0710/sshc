import type { KeyboardEvent } from "react";
import type { PasswordVaultStatus } from "../api/vault";
import { useTranslate } from "../i18n/context";
import { newMasterPasswordProblems } from "../secrets/newMasterPasswordProblems";
import { isImeComposing } from "../ui/imeComposition";
import { PasswordField } from "../ui/PasswordField";
import { Button } from "../ui/surface";

// ConnectionVaultUnlock asks for the master password before a connection that keeps a password in the vault
// is saved: it unlocks the vault, or creates it, asking for the password twice only then. Creating a
// connection and editing one show the same fields.
export function ConnectionVaultUnlock({
  vault,
  masterPassword,
  onMasterPasswordChange,
  masterConfirmation,
  onMasterConfirmationChange,
  canOpen,
  busy,
  onOpen,
}: {
  vault: PasswordVaultStatus;
  masterPassword: string;
  onMasterPasswordChange: (value: string) => void;
  masterConfirmation: string;
  onMasterConfirmationChange: (value: string) => void;
  canOpen: boolean;
  busy: boolean;
  onOpen: () => void;
}) {
  const t = useTranslate();
  const problems = vault.exists ? {} : newMasterPasswordProblems(t, {
    password: masterPassword, confirmation: masterConfirmation, minimum: vault.minPassphraseLength,
  });

  // この欄は接続先を作成・編集するフォームの中にあり、フォームは入れ子にできない。Enter で外側のフォームを送らず、
  // 下のボタンと同じことをする。
  function openOnEnter(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter" || isImeComposing(event) || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    if (canOpen && !busy) onOpen();
  }

  return (
    <div onKeyDown={openOnEnter} className="flex flex-col gap-2.5 rounded-inset bg-notice p-3">
      <p className="text-xs leading-[18px] text-ink">
        {t(vault.exists ? "conn.vaultLockedBeforeSave" : "conn.vaultMissingBeforeSave")}
      </p>
      <PasswordField label={t("conn.createMasterPassword")} value={masterPassword} onChange={onMasterPasswordChange} error={problems.password} />
      {vault.exists ? null : (
        <PasswordField label={t("conn.createConfirmMaster")} value={masterConfirmation} onChange={onMasterConfirmationChange} error={problems.confirmation} />
      )}
      <Button kind="primary" className="self-start" disabled={!canOpen} busy={busy} busyLabel={t(vault.exists ? "busy.unlocking" : "busy.creating")} onClick={onOpen}>
        {t(vault.exists ? "conn.createUnlockVault" : "conn.createInitialiseVault")}
      </Button>
    </div>
  );
}
