import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { InputDialog } from "../ui/InputDialog";
import { uniqueNameProblemMessage } from "../ui/nameProblemMessage";

// Naming a workspace, for creating one or renaming one. A built-in workspace
// may be given an empty name, which brings back the name the screen gives it.
export function WorkspaceNameDialog({
  heading,
  submitLabel,
  savedName,
  takenNames,
  allowEmpty,
  busyLabel,
  error,
  onSubmit,
  onCancel,
}: {
  heading: string;
  submitLabel: string;
  // savedName は、名前を変えるワークスペースの保存済みの名前。作成するときは undefined。
  savedName: string | undefined;
  // takenNames は、ほかのワークスペースが使っている名前。
  takenNames: readonly string[];
  allowEmpty: boolean;
  busyLabel: string;
  // error は、エンジンが名前を断った理由である。
  error: string;
  // onSubmit の Promise が終わるまで、ダイアログは開いたまま待つ。先に閉じると、断られたときに入力した名前が消える。
  onSubmit: (name: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslate();
  return (
    <InputDialog
      id="workspace-name-heading"
      heading={heading}
      label={t("workspace.nameLabel")}
      initialValue={savedName ?? ""}
      submitLabel={submitLabel}
      busyLabel={busyLabel}
      cancelLabel={t("workspace.cancel")}
      validate={(value) => value === "" && allowEmpty ? "" : uniqueNameProblemMessage(t, "workspace", { name: value, savedName, takenNames })}
      error={error}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  );
}

// Deleting a workspace closes nothing: its sessions move to the default one.
export function DeleteWorkspaceDialog({
  name,
  sessionCount,
  destinationName,
  onDelete,
  onCancel,
}: {
  name: string;
  sessionCount: number;
  // destinationName is the default workspace the sessions move to, as shown.
  destinationName: string;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const t = useTranslate();
  return (
    <ConfirmDialog
      id="workspace-delete-heading"
      heading={t("workspace.deleteHeading", { name })}
      body={
        <p className="text-sm text-ink-muted">
          {sessionCount === 0 ? t("workspace.deleteEmptyBody") : t("workspace.deleteBody", { count: String(sessionCount), destination: destinationName })}
        </p>
      }
      confirmLabel={t("workspace.confirmDelete")}
      busyLabel={null}
      cancelLabel={t("workspace.cancel")}
      onCancel={onCancel}
      onConfirm={onDelete}
    />
  );
}
