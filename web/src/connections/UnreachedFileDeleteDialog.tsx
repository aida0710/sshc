import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { codeBlock } from "../ui/form";
import type { UnreachedFileDeletionTarget } from "./useUnreachedFileDeletion";

type UnreachedFileDeleteDialogProps = {
  target: UnreachedFileDeletionTarget;
  // 消せるまでダイアログを開いたまま待つ。断られた理由は error で中に出す。
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
  error: string;
};

// UnreachedFileDeleteDialog は、どのグループからも読み込まれていないファイルを消す前に、中身を見せて確かめる。
// このファイルの接続先は一覧に出ていないので、何が消えるかは中身を見ないと分からない。
export function UnreachedFileDeleteDialog({ target, onConfirm, onCancel, error }: UnreachedFileDeleteDialogProps) {
  const t = useTranslate();
  return (
    <ConfirmDialog
      id="unreached-file-delete-heading"
      heading={t("groupNotices.deleteFileHeading")}
      body={(
        <div className="flex flex-col gap-3">
          <p className="break-all font-mono text-sm text-ink">{target.path}</p>
          <p className="text-sm text-ink-muted">{t("groupNotices.deleteFileBody")}</p>
          <pre aria-label={t("groupNotices.deleteFileContents")} tabIndex={0} className={`max-h-48 ${codeBlock}`}>{target.contents}</pre>
        </div>
      )}
      confirmLabel={t("groupNotices.deleteFileConfirm")}
      busyLabel={t("busy.deleting")}
      cancelLabel={t("groupDialog.cancel")}
      onConfirm={onConfirm}
      onCancel={onCancel}
      error={error}
    />
  );
}
