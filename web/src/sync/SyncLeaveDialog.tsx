import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { DiscardDraftDialog } from "../ui/DiscardDraftDialog";

const headingId = "sync-leave-heading";

// SyncLeaveDialog は、Syncの画面を離れると失われるものがあるときに確かめる。keyNotCopied は、1回だけ表示する
// 暗号化キーを作っている途中か、まだコピーしていないか、exclusionsDirty は、除外ルールの変更を保存していないか。
export function SyncLeaveDialog({ keyNotCopied, exclusionsDirty, onLeave, onStay }: {
  keyNotCopied: boolean;
  exclusionsDirty: boolean;
  onLeave: () => void;
  onStay: () => void;
}) {
  const t = useTranslate();
  if (!keyNotCopied) return <DiscardDraftDialog id={headingId} onConfirm={onLeave} onCancel={onStay} />;
  return (
    <ConfirmDialog
      id={headingId}
      heading={t("sync.keyLeaveHeading")}
      body={(
        <>
          <p className="text-sm text-ink-muted">{t("sync.keyLeaveBody")}</p>
          {exclusionsDirty ? <p className="text-sm text-ink-muted">{t("sync.keyLeaveExclusions")}</p> : null}
        </>
      )}
      confirmLabel={t("sync.keyLeaveConfirm")}
      busyLabel={null}
      cancelLabel={t("sync.keyLeaveCancel")}
      onConfirm={onLeave}
      onCancel={onStay}
    />
  );
}
