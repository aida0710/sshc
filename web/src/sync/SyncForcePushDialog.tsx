import { useRef, useState } from "react";
import type { Translate } from "../i18n/context";
import { CheckboxField, Field, control } from "../ui/form";
import { Button, Notice } from "../ui/surface";
import { ModalShell } from "../ui/ModalShell";
import { SyncErrorNotice } from "./SyncErrorNotice";
import { ActionArea } from "../ui/ActionArea";
import { DialogHeading } from "../ui/DialogHeading";
import { DialogScrollBody } from "../ui/DialogScrollBody";

// 送信の失敗は、このダイアログの中に出す。背面の画面に出すとダイアログに隠れる。
type SyncForcePushDialogProps = {
  busy: boolean;
  error: string;
  errorCode: string;
  keyConfigured: boolean;
  message: string;
  t: Translate;
  onMessageChange: (message: string) => void;
  onClose: () => void;
  onSubmit: () => void;
};

export function SyncForcePushDialog({
  busy,
  error,
  errorCode,
  keyConfigured,
  message,
  t,
  onMessageChange,
  onClose,
  onSubmit,
}: SyncForcePushDialogProps) {
  const [confirmed, setConfirmed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <ModalShell
      labelledBy="sync-force-push-heading"
      onDismiss={() => {
        if (!busy) onClose();
      }}
      initialFocusRef={cancelRef}
      placement="sheet"
      layout="bands"
      panelClassName="max-h-[90vh] w-full max-w-lg"
    >
        <DialogHeading id="sync-force-push-heading" placement="band" heading={t("sync.forceHeading")} />
        <DialogScrollBody className="gap-4">
          <Notice tone="danger">{t("sync.forceHint")}</Notice>
          <SyncErrorNotice message={error} code={errorCode} />
          <Field label={t("sync.commitMessage")}>
            <input
              value={message}
              maxLength={240}
              onChange={(event) => onMessageChange(event.target.value)}
              className={control}
            />
          </Field>
          <CheckboxField label={t("sync.forceConfirm")} checked={confirmed} onChange={setConfirmed} tone="danger" />
        </DialogScrollBody>
        <ActionArea placement="band" className="px-4 py-3">
          <Button ref={cancelRef} disabled={busy} onClick={onClose}>{t("sync.dialogCancel")}</Button>
          <Button
            kind="danger"
            busy={busy}
            busyLabel={t("busy.replacing")}
            disabled={!confirmed || !keyConfigured || message.trim() === ""}
            onClick={onSubmit}
          >
            {t("sync.forcePush")}
          </Button>
        </ActionArea>
    </ModalShell>
  );
}
