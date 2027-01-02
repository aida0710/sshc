import { useTranslate } from "../i18n/context";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { fieldErrorText } from "../ui/form";
import { groupNameProblem } from "../ui/groupNameProblem";
import { Button } from "../ui/surface";
import type { GroupFromFolder } from "./useGroupFromFolder";

// UndeclaredFolderAction は、グループとして宣言していない鍵のフォルダに添える［グループとして追加］である。グループに
// 使用できない名前のフォルダでは、ボタンの代わりに理由を出す。理由はフォルダの名前を変えるまで残るので、折りたたむ。
export function UndeclaredFolderAction({ folder, groupNames, groupFromFolder, disabled }: {
  folder: string;
  groupNames: readonly string[];
  groupFromFolder: GroupFromFolder;
  disabled: boolean;
}) {
  const t = useTranslate();
  const nameProblem = groupNameProblem(t, { name: folder, current: null, groupNames });
  if (nameProblem !== "") {
    return (
      <details className="text-xs leading-[18px] text-ink-muted">
        {/* スマホでは、この画面のボタンと同じ高さ（KeysScreen の min-h-10）にして、指で押せるようにする。 */}
        <DisclosureSummary className="min-h-10 sm:min-h-0">{t("keys.folderCannotBeGroup")}</DisclosureSummary>
        <p className="mt-1 break-words">{t("keys.folderNameProblem", { reason: nameProblem })}</p>
      </details>
    );
  }
  const { creating, failure, create } = groupFromFolder;
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        small
        busy={creating === folder}
        busyLabel={t("busy.adding")}
        disabled={disabled || creating !== null}
        onClick={() => create(folder)}
      >
        {t("groupNotices.declare")}
      </Button>
      {failure?.folder === folder ? <p role="alert" className={`break-words ${fieldErrorText}`}>{failure.message}</p> : null}
    </div>
  );
}
