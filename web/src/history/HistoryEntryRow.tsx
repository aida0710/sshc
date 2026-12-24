import type { HistoryEntry } from "../api/config";
import { useLanguage } from "../i18n/context";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { formatDateTime } from "../ui/format";
import { Button } from "../ui/surface";
import { Tag } from "../ui/Tag";
import { historyOperationLabelKey, historyStatusLabelKey, restorableFileName, shownHistoryPaths } from "./historyLabels";

// 日時、変更の名前とファイル、（1ファイルの変更だけ）復元のボタン。スマホでは日時を上の行に置く。日時は、ファイルを
// 開いて行が高くなっても、変更の名前の横に残す。
const entryColumns = "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1.5 py-3.5 md:grid-cols-[10rem_minmax(0,1fr)_auto]";

const filePath = "font-mono text-xs text-ink-faint";

type HistoryEntryRowProps = {
  entry: HistoryEntry;
  onRestore: (path: string) => void;
};

// HistoryEntryRow は、済んだ変更1件の行。いくつものファイルを変えたものは、件数の下にたたみ、開くと1行に1つずつ、
// 復元のボタンと並べる。
export function HistoryEntryRow({ entry, onRestore }: HistoryEntryRowProps) {
  const { t, locale } = useLanguage();
  const restorable = new Set(entry.restorable ?? []);
  // Android のアプリは sshc のファイルのパスを出さないが、復元できるものは、中身の名前で出す。
  const files = entry.paths.filter((path) => restorable.has(path) || shownHistoryPaths([path]) !== "");
  const restoreButton = (path: string) => restorable.has(path) ? (
    <Button className="shrink-0 self-center" aria-label={t("history.restorePath", { path: restorableFileName(path, t) })} onClick={() => onRestore(path)}>
      {t("history.restore")}
    </Button>
  ) : null;
  const [onlyFile] = files;
  return (
    <li className={entryColumns}>
      <time dateTime={entry.startedAt} title={new Date(entry.startedAt).toLocaleString(locale)} className="col-span-full text-xs text-ink-muted md:col-span-1 md:leading-6">
        {formatDateTime(entry.startedAt, locale)}
      </time>
      <div className={`min-w-0 ${files.length > 1 ? "col-span-2" : ""}`}>
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-ink">{t(historyOperationLabelKey(entry.operation, entry.paths))}</p>
          <Tag>{t(historyStatusLabelKey(entry.status))}</Tag>
        </div>
        {files.length > 1 ? (
          <details className="group/files mt-1">
            <DisclosureSummary className="text-xs text-ink-muted">
              <span className="shrink-0">{t("history.fileCount", { count: files.length })}</span>
              <span title={shownHistoryPaths(files)} className={`min-w-0 truncate group-open/files:hidden ${filePath}`}>{shownHistoryPaths(files)}</span>
            </DisclosureSummary>
            <ul className="mt-1.5 divide-y divide-line">
              {files.map((path) => (
                <li key={path} className="flex items-center justify-between gap-3 py-1.5">
                  <span className={`min-w-0 [overflow-wrap:anywhere] ${filePath}`}>{restorableFileName(path, t)}</span>
                  {restoreButton(path)}
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <p className={`mt-1 [overflow-wrap:anywhere] empty:hidden ${filePath}`}>{shownHistoryPaths(files)}</p>
        )}
      </div>
      {files.length === 1 && onlyFile !== undefined ? restoreButton(onlyFile) : null}
    </li>
  );
}
