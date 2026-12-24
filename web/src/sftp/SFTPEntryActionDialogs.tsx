import { useId, type RefObject } from "react";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { InputDialog } from "../ui/InputDialog";
import { ConfirmedItemList } from "./ConfirmedItemList";
import { entryInputDialogText } from "./entryInputDialogText";
import { isRemoteDirectoryInput } from "./remotePathInput";
import type { SFTPEntryActionsModel } from "./useSFTPEntryActions";

export function SFTPEntryActionDialogs({ actions, currentPath, returnFocusRef }: {
  actions: SFTPEntryActionsModel;
  currentPath: string;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslate();
  const id = useId();
  const { inputIntent, deleting, deletingFrom } = actions;
  const inputText = inputIntent === null ? null : entryInputDialogText(inputIntent, currentPath);
  return (
    <>
      {deleting === null || deletingFrom === null ? null : (
        <ConfirmDialog
          id={`${id}-delete`}
          heading={deletingFrom.local
            ? t(deleting.length === 1 ? "sftp.deleteLocalHeading" : "sftp.deleteLocalHeadingCount", { count: deleting.length })
            : t(deleting.length === 1 ? "sftp.deleteHeading" : "sftp.deleteHeadingCount", { alias: deletingFrom.alias, count: deleting.length })}
          body={<div className="space-y-2 text-sm text-ink-muted">
            {deleting.some((entry) => entry.type === "directory") ? <p>{t("sftp.deleteContentsWarning")}</p> : null}
            <p>{t(deletingFrom.local ? "sftp.deleteLocalWarning" : "sftp.deleteWarning")}</p>
            <ConfirmedItemList items={deleting.map((entry) => entry.path)} />
          </div>}
          confirmLabel={t("sftp.delete")}
          busyLabel={t("busy.deleting")}
          cancelLabel={t("sftp.cancel")}
          returnFocusRef={returnFocusRef}
          onConfirm={actions.remove}
          onCancel={actions.cancelDelete}
          busy={actions.acting}
          error={actions.deleteProblem}
        />
      )}
      {inputIntent === null || inputText === null ? null : (
        <InputDialog
          id={`${id}-input`}
          heading={t(inputText.heading)}
          label={t(inputText.label)}
          initialValue={inputText.initialValue}
          submitLabel={t(inputText.submit)}
          busyLabel={t(inputText.busy)}
          cancelLabel={t("sftp.cancel")}
          returnFocusRef={returnFocusRef}
          entersName={inputIntent.kind !== "moveTo"}
          validate={(value) => {
            if (inputIntent.kind === "moveTo") return isRemoteDirectoryInput(value) ? "" : t("sftp.pathAbsolute");
            if (value === "") return t("sftp.nameRequired");
            if (value === "." || value === ".." || /[/\\\0]/.test(value)) return t("sftp.nameInvalid");
            if (inputIntent.kind === "rename" && value === inputIntent.entry.name) return t("sftp.renameUnchanged");
            if (inputIntent.kind === "duplicate" && value === inputIntent.entry.name) return t("sftp.renameUnchanged");
            return "";
          }}
          onSubmit={actions.submit}
          onCancel={actions.cancelInput}
          error={actions.inputProblem}
        />
      )}
    </>
  );
}
