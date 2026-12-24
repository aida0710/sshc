import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { ConfirmedItemList } from "./ConfirmedItemList";

// SFTPOverwriteConfirmDialog は、コピー先のファイルを置き換える前に、どこのどのファイルかを確かめる。
export function SFTPOverwriteConfirmDialog({ target, files, onConfirm, onCancel }: {
  target: string;
  files: string[];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const id = useId();
  return (
    <ConfirmDialog
      id={id}
      heading={t("sftp.compare.overwriteHeading")}
      body={<div className="space-y-2 text-sm text-ink-muted">
        <p className="[overflow-wrap:anywhere]">{t("sftp.compare.overwriteBody", { target, count: files.length })}</p>
        <ConfirmedItemList items={files} />
      </div>}
      confirmLabel={t("sftp.compare.overwriteConfirm")}
      busyLabel={null}
      cancelLabel={t("sftp.cancel")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
