import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { IconButton } from "../ui/IconButton";
import { SFTPFilterField } from "./SFTPFilterField";
import { SFTPSelectionName } from "./SFTPSelectionName";
import type { SFTPSearchModel } from "./useSFTPSearch";

// SFTPNarrowSelectionName は、狭いペインの選択の帯に、選んだものの名前を出す。名前、絞り込みの欄、［リスト｜グリッド］を
// 1行に並べる幅が無いので、絞り込み中は印だけを出す。印を押すと、選んだまま、名前の場所に欄を出す。欄を離れると名前に戻る。
export function SFTPNarrowSelectionName({ label, search, recursive }: {
  label: string;
  search: SFTPSearchModel;
  recursive: boolean;
}) {
  const t = useTranslate();
  const [filterOpen, setFilterOpen] = useState(false);
  if (filterOpen) {
    return (
      <div className="min-w-20 grow" onBlur={() => setFilterOpen(false)}>
        <SFTPFilterField search={search} recursive={recursive} autoFocus />
      </div>
    );
  }
  return (
    <>
      {/* 切れても読める幅（80px）を残す。絞り込み中は、いちばん狭いペイン（300px）でも印と［リスト｜グリッド］が
          はみ出さないように、残りの幅（38px）まで名前を切る。選んだ行は一覧でも分かる。 */}
      <SFTPSelectionName label={label} className={search.isFiltering ? "min-w-9" : "min-w-20"} />
      {search.isFiltering ? (
        <IconButton label={t("sftp.filteredBy", { filter: search.filter.trim() })} size="toolbar" tone="plain" className="text-accent" onClick={() => setFilterOpen(true)}>
          <Icon name="search" className="size-4" />
        </IconButton>
      ) : null}
    </>
  );
}
