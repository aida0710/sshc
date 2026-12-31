import { useTranslate } from "../i18n/context";
import { isImeComposing } from "../ui/imeComposition";
import { SearchField } from "../ui/SearchField";
import type { SFTPSearchModel } from "./useSFTPSearch";

// SFTPFilterField は、PC の画面で、一覧を絞り込む欄。recursive なら、Enter でこのフォルダ配下を検索する。
export function SFTPFilterField({ search, recursive, autoFocus = false }: {
  search: SFTPSearchModel;
  recursive: boolean;
  autoFocus?: boolean;
}) {
  const t = useTranslate();
  const content = search.mode === "content";
  return (
    <SearchField
      size="toolbar"
      autoFocus={autoFocus}
      label={t(content ? "sftp.search.contentPlaceholder" : "sftp.filter")}
      value={search.filter}
      onChange={search.setFilter}
      onKeyDown={(event) => {
        if (isImeComposing(event) || event.key !== "Enter" || !recursive) return;
        event.preventDefault();
        void search.runSearch();
      }}
      placeholder={t(content ? "sftp.search.contentPlaceholder" : "sftp.filterPlaceholder")}
    />
  );
}
