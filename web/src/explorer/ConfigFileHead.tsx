import { tagClass } from "../ui/Tag";
import type { FileContents } from "../api/config";
import { useTranslate } from "../i18n/context";
import { ActionMenu, type ActionMenuItem } from "../ui/ActionMenu";
import { Button } from "../ui/surface";
import { sectionHeading } from "../ui/form";

// ConfigFileHead は、開いているファイルの見出しの行である。状態の点・名前・編集できるかのバッジと、
// ファイルとディレクトリの操作の「…」、プレビューのボタンを並べる。
export function ConfigFileHead({
  file,
  modified,
  actions,
  previewing,
  busy,
  onPreview,
}: {
  file: FileContents;
  modified: boolean;
  actions: readonly ActionMenuItem[];
  previewing: boolean;
  // busy は、SSH Config のどれかの操作を待っている間である。終わるまでボタンを止める。
  busy: boolean;
  onPreview: () => void;
}) {
  const t = useTranslate();
  const name = file.file.path ?? file.file.absolute;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-2">
      {/* 名前は切らずに折り返す。同じ行に入りきらないときは、バッジとボタンが次の行へ移る。 */}
      <div className="flex min-w-0 max-w-full items-baseline gap-2.5">
        <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 self-start rounded-full ${modified ? "bg-notice-ink" : file.editable ? "bg-live" : "bg-ink-faint"}`} />
        <h3 className={`${sectionHeading} min-w-0 font-mono [overflow-wrap:anywhere]`}>{name}</h3>
      </div>
      <span className={tagClass("neutral")}>
        {file.editable ? t("explorer.editable") : t("explorer.readOnly")}
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ActionMenu
          label={t("explorer.fileActions", { path: name })}
          items={actions}
          triggerSize="panel"
        />
        <Button className="min-h-10 md:min-h-0" busy={previewing} busyLabel={t("busy.loading")} disabled={busy} onClick={onPreview}>
          {t("explorer.preview")}
        </Button>
      </div>
    </div>
  );
}
