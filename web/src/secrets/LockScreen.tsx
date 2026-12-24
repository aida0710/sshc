import { PasswordlessSwitch } from "./PasswordlessSwitch";
import { useState } from "react";
import { ApiError, failureCode, type RequestFailureDiagnostic } from "../api/client";
import { vaultApi, type PasswordVaultStatus, type VaultApi } from "../api/vault";
import { useLanguage } from "../i18n/context";
import { CheckboxField, control } from "../ui/form";
import { EntryPreferences } from "../ui/EntryPreferences";
import { EntryScreen } from "../ui/EntryScreen";
import { PasswordField } from "../ui/PasswordField";
import { hasOnScreenKeyboard } from "../ui/softKeyboard";
import { Button, Notice } from "../ui/surface";
import { ErrorDiagnosticNotice } from "../shell/ErrorDiagnosticNotice";
import { SignOutButton } from "../session/SignOutButton";
import type { InputLeftOut } from "../routing/draftsAcrossLock";
import { isAcceptedButShort, meetsMasterPasswordMinimum } from "./masterPasswordLength";
import { newMasterPasswordProblems } from "./newMasterPasswordProblems";
import { vaultFailureMessage } from "./vaultFailureMessage";

// The lock screen's fields and button are taller than a page's, as in the design.
const largeField = `${control} h-[38px]`;

type LockScreenProps = {
  exists: boolean;
  passwordless?: boolean;
  // PasswordVaultStatus.minPassphraseLength, needed only to create a vault.
  minPassphraseLength?: number | undefined;
  onOpen: (status?: PasswordVaultStatus) => void;
  onExists?: () => void;
  version?: string;
  // offerSignOut shows sign-out for the whole-app lock screen, so a browser can
  // leave without the master password. The Passwords panel has the menu instead.
  offerSignOut?: boolean;
  // discardedInput は、ロックしたときに残せずに消えた、保存していない入力である。
  discardedInput?: InputLeftOut;
  api?: Pick<VaultApi, "passwordVault" | "initialiseVault" | "unlockVault" | "recoverCompatibleVault" | "resetUnsupportedVault">;
};

export function LockScreen({
  exists,
  passwordless = false,
  minPassphraseLength,
  onOpen,
  onExists = () => undefined,
  version = "",
  offerSignOut = false,
  discardedInput = "nothing",
  api = vaultApi,
}: LockScreenProps) {
  const { t } = useLanguage();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [diagnostic, setDiagnostic] = useState<RequestFailureDiagnostic | null>(null);
  const [versionMismatch, setVersionMismatch] = useState<{
    kind: "older" | "newer";
    current: number;
    required: number;
  } | null>(null);
  const [resetAcknowledged, setResetAcknowledged] = useState(false);
  // running は、待っている操作（開く・作る、互換のバックアップから戻す、作り直す）。押したボタンだけを busy にする。
  const [running, setRunning] = useState<"submit" | "recover" | "reset" | null>(null);
  const busy = running !== null;
  const [withoutPassword, setWithoutPassword] = useState(false);
  const noPassword = exists ? passwordless : withoutPassword;
  const tooShort = !noPassword && (exists ? password === "" : !meetsMasterPasswordMinimum(password, minPassphraseLength));
  const mismatched = !exists && !noPassword && confirmation !== password;
  const problems = exists ? {} : newMasterPasswordProblems(t, { password, confirmation, minimum: minPassphraseLength });

  // vaultCreatedElsewhere は、作ろうとした Vault を、その間にほかの画面が作ったかを確かめる。
  async function vaultCreatedElsewhere(): Promise<boolean> {
    try {
      return (await api.passwordVault()).exists;
    } catch {
      // The original failure remains the most useful safe diagnostic.
      return false;
    }
  }

  async function submit() {
    if (busy || tooShort || mismatched) return;
    setRunning("submit");
    setError("");
    setDiagnostic(null);
    setVersionMismatch(null);
    setResetAcknowledged(false);
    try {
      const status = exists
        ? await api.unlockVault(noPassword ? "" : password)
        : await api.initialiseVault(noPassword ? "" : password);
      setPassword("");
      setConfirmation("");
      onOpen(status);
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : "network_request_failed";
      const method = "POST";
      const path = exists ? "/api/v1/passwords/unlock" : "/api/v1/passwords/initialise";
      const failureMessage = t(exists ? "lock.unlockFailed" : "lock.createFailed");
      // A mistyped or too short password is the person's own mistake, said plainly below the field; the
      // diagnostic with the error code is for failures they cannot fix by typing again.
      const typingMistake = code === "wrong_passphrase" || code === "passphrase_too_short";
      setDiagnostic(typingMistake ? null : {
        code,
        status: caught instanceof ApiError ? caught.status : 0,
        method,
        path,
        ...(caught instanceof ApiError && typeof caught.problem?.detail === "string"
          ? { detail: caught.problem.detail }
          : {}),
      });
      if (code === "vault_already_exists" && await vaultCreatedElsewhere()) {
        setPassword("");
        setConfirmation("");
        onExists();
        setError(t("lock.alreadyExists"));
        return;
      }
      switch (code) {
        case "passphrase_too_short":
          setError(minPassphraseLength === undefined ? failureMessage : t("lock.tooShort", { count: minPassphraseLength }));
          break;
        case "vault_schema_older":
        case "vault_schema_newer": {
          const current = caught instanceof ApiError && typeof caught.problem?.currentVersion === "number"
            ? caught.problem.currentVersion
            : 0;
          const required = caught instanceof ApiError && typeof caught.problem?.requiredVersion === "number"
            ? caught.problem.requiredVersion
            : 0;
          const kind = code === "vault_schema_older" ? "older" : "newer";
          setVersionMismatch({ kind, current, required });
          setError(t(kind === "older" ? "lock.schemaOlder" : "lock.schemaNewer", { current, required }));
          break;
        }
        case "vault_migration_failed": {
          const current = caught instanceof ApiError && typeof caught.problem?.currentVersion === "number"
            ? caught.problem.currentVersion
            : 0;
          const required = caught instanceof ApiError && typeof caught.problem?.requiredVersion === "number"
            ? caught.problem.requiredVersion
            : 0;
          setError(t("lock.migrationFailed", { current, required }));
          break;
        }
        case "vault_envelope_unsupported":
          setError(t("lock.envelopeUnsupported"));
          break;
        default:
          setError(vaultFailureMessage(t, failureMessage, code));
      }
    } finally {
      setRunning(null);
    }
  }

  async function recoverCompatibleBackup() {
    setRunning("recover");
    setError("");
    try {
      const status = await api.recoverCompatibleVault(password);
      setPassword("");
      setVersionMismatch(null);
      onOpen(status);
    } catch (caught) {
      const code = failureCode(caught);
      setError(code === "vault_compatible_backup_missing"
        ? t("lock.noCompatibleBackup")
        : vaultFailureMessage(t, t("lock.recoveryFailed"), code));
    } finally {
      setRunning(null);
    }
  }

  async function resetUnsupportedVault() {
    if (!resetAcknowledged) return;
    setRunning("reset");
    setError("");
    try {
      const status = await api.resetUnsupportedVault(password);
      setPassword("");
      setVersionMismatch(null);
      setResetAcknowledged(false);
      onOpen(status);
    } catch (caught) {
      setError(vaultFailureMessage(t, t("lock.resetFailed"), failureCode(caught)));
    } finally {
      setRunning(null);
    }
  }

  const noRecovery = noPassword ? undefined : <Notice compact live={false}>{t("lock.noRecovery")}</Notice>;
  const discarded = discardedInput === "nothing" ? undefined : (
    <Notice compact>{t(discardedInput === "secrets" ? "lock.discardedSecrets" : "lock.discardedChanges")}</Notice>
  );
  return (
    <EntryScreen
      heading={t("shell.title")}
      description={exists ? t(noPassword ? "lock.explainPasswordless" : "lock.explainOpen") : t("lock.explainNew")}
      asideNote={exists ? discarded : noRecovery}
      corner={<EntryPreferences />}
      footer={offerSignOut ? <SignOutButton /> : undefined}
    >
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {diagnostic === null ? null : (
          <ErrorDiagnosticNotice diagnostic={diagnostic} version={version} onClose={() => setDiagnostic(null)} />
        )}
        {error === "" ? null : <Notice tone="danger">{error}</Notice>}
        {versionMismatch === null ? null : (
          <div className="flex flex-col gap-3 rounded-inset bg-well p-4">
            <p className="text-sm leading-6 text-ink-muted">{t("lock.schemaRecoveryHint")}</p>
            <Button type="button" busy={running === "recover"} busyLabel={t("busy.restoring")} disabled={busy || tooShort} onClick={() => void recoverCompatibleBackup()}>
              {t("lock.restoreCompatibleBackup")}
            </Button>
            <CheckboxField label={t("lock.resetUnsupportedAcknowledge")} checked={resetAcknowledged} onChange={setResetAcknowledged} tone="danger" />
            <Button
              kind="danger"
              type="button"
              busy={running === "reset"}
              busyLabel={t("busy.creating")}
              disabled={busy || tooShort || !resetAcknowledged}
              onClick={() => void resetUnsupportedVault()}
            >
              {t("lock.resetUnsupported")}
            </Button>
          </div>
        )}
        {exists ? null : <PasswordlessSwitch checked={withoutPassword} onChange={setWithoutPassword} />}
        {noPassword ? (exists ? <p className="text-sm text-ink-muted">{t("lock.withoutPasswordHint")}</p> : null) : <>
          <PasswordField label={t("lock.password")} value={password} onChange={setPassword} error={problems.password} autoFocus={!hasOnScreenKeyboard()} inputClassName={largeField} />
          {exists ? null : (
            <PasswordField label={t("lock.confirm")} value={confirmation} onChange={setConfirmation} error={problems.confirmation} inputClassName={largeField} />
          )}
        </>}
        {!exists && !noPassword && isAcceptedButShort(password, minPassphraseLength) ? <p className="text-sm text-ink-muted">{t("lock.shortPasswordHint")}</p> : null}
        <Button kind="primary" className="h-[38px] w-full text-sm" type="submit" busy={running === "submit"} busyLabel={t(exists ? "busy.unlocking" : "busy.creating")} disabled={busy || tooShort || mismatched}>
          {exists ? t("lock.open") : t("lock.create")}
        </Button>
      </form>
    </EntryScreen>
  );
}

