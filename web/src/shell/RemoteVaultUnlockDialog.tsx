import { useId, type RefObject } from "react";
import type { RemoteEnginesApi } from "../api/remoteEngines";
import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import { useRemoteVaultUnlockForm } from "../terminal/useRemoteVaultUnlockForm";
import { ModalShell } from "../ui/ModalShell";
import { PasswordField } from "../ui/PasswordField";
import { hasOnScreenKeyboard } from "../ui/softKeyboard";
import { Button } from "../ui/surface";
import { ActionArea } from "../ui/ActionArea";
import { DialogHeading } from "../ui/DialogHeading";

// RemoteVaultUnlockDialog asks for the Vault password of a run-target engine
// when the user chooses to unlock it from the engine information dialog.
export function RemoteVaultUnlockDialog({
  runTarget,
  api,
  onUnlocked,
  onClose,
  returnFocusRef,
}: {
  runTarget: string;
  api: RemoteEnginesApi;
  onUnlocked: () => void;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const t = useTranslate();
  const headingId = useId();
  const form = useRemoteVaultUnlockForm({ runTarget, api, translate: t, onUnlocked });
  const { busy } = form;
  const name = runTargetName(runTarget);

  return (
    <ModalShell
      labelledBy={headingId}
      onDismiss={onClose}
      dismissible={!busy}
      {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
      panelClassName="w-full max-w-sm"
    >
      <form onSubmit={(event) => void form.unlock(event)} className="flex flex-col gap-3">
        <DialogHeading id={headingId} heading={t("runTarget.unlockHeading", { alias: name })} />
        <p className="text-sm text-ink-muted">{t("runTarget.unlockBody", { alias: name })}</p>
        <PasswordField label={t("runTarget.unlockPassword", { alias: name })} value={form.password} onChange={form.setPassword} error={form.error} disabled={busy} autoFocus={!hasOnScreenKeyboard()} />
        <ActionArea placement="inline">
          <Button disabled={busy} onClick={onClose}>{t("runTarget.unlockCancel")}</Button>
          <Button type="submit" kind="primary" busy={busy} busyLabel={t("busy.unlocking")} disabled={form.password === ""}>
            {t("runTarget.unlock")}
          </Button>
        </ActionArea>
      </form>
    </ModalShell>
  );
}
