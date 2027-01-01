import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import type { SFTPSearchModel } from "./useSFTPSearch";
import { isImeComposing } from "../ui/imeComposition";
import { literalTextEntry } from "../ui/softKeyboard";
import { IconButton } from "../ui/IconButton";

export function SFTPCompactSelection({ search, label, menuLabel, expanded, onClear, onMenu }: {
  search: SFTPSearchModel;
  label: string;
  menuLabel: string;
  expanded: boolean;
  onClear: () => void;
  onMenu: (button: HTMLButtonElement) => void;
}) {
  const t = useTranslate();
  return <>
    <IconButton label={t("sftp.clearSelection")} size="barLarge" ground="none" className="active:bg-select-fill" onClick={onClear}><Icon name="close" className="size-5" /></IconButton>
    <span title={label} className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
    {/* 選んでいるあいだは絞り込みの欄が出ないので、絞り込み中であることをこのボタンの色と名前で示す。 */}
    <IconButton label={search.isFiltering ? t("sftp.filteredBy", { filter: search.filter.trim() }) : t("sftp.mobile.search")} size="barLarge"
      tone={search.isFiltering ? "plain" : "muted"} ground="none" className={`active:bg-select-fill ${search.isFiltering ? "text-accent" : ""}`}
      aria-expanded="false" onClick={() => search.setMobileSearchOpen(true)}><Icon name="search" className="size-5" /></IconButton>
    <IconButton label={menuLabel} size="barLarge" ground="none" className="active:bg-select-fill" aria-haspopup="menu" aria-expanded={expanded} onClick={(event) => onMenu(event.currentTarget)}><Icon name="moreHorizontal" className="size-5" /></IconButton>
  </>;
}

export function SFTPCompactSearch({ search, recursive, disabled, onOptions }: {
  search: SFTPSearchModel;
  recursive: boolean;
  disabled: boolean;
  onOptions: () => void;
}) {
  const t = useTranslate();
  return <>
    {/* search-field-exempt: スマホのバーの行そのものが欄なので、虫眼鏡を持たず、バーの高さ（48px）にする。 */}
    <input {...literalTextEntry} ref={search.searchInput} type="search"
      aria-label={t(search.mode === "content" ? "sftp.search.contentPlaceholder" : "sftp.filter")}
      placeholder={t(search.mode === "content" ? "sftp.search.contentPlaceholder" : "sftp.filterPlaceholder")}
      value={search.filter} onChange={(event) => search.setFilter(event.target.value)}
      onKeyDown={(event) => { if (isImeComposing(event) || event.key !== "Enter") return; event.preventDefault(); if (recursive) void search.runSearch(); event.currentTarget.blur(); }}
      className="ml-2 h-12 min-w-0 flex-1 rounded-md border border-control-line bg-control px-2 text-base" />
    {recursive ? <>
      <IconButton label={t("sftp.search.mode")} size="barLarge" ground="none" className="active:bg-select-fill" onClick={onOptions}><Icon name="settings" className="size-5" /></IconButton>
      <IconButton label={search.searching ? t("sftp.search.stop") : t("sftp.searchBelow")} size="barLarge" ground="none" className="active:bg-select-fill" disabled={!search.searching && (disabled || search.filter.trim() === "")}
        onClick={() => { search.searchInput.current?.blur(); if (search.searching) search.cancelSearch(); else void search.runSearch(); }}><Icon name={search.searching ? "close" : "search"} className="size-5" /></IconButton>
    </> : null}
    <IconButton label={t("sftp.close")} size="barLarge" ground="none" className="active:bg-select-fill" onClick={() => { search.setMobileSearchOpen(false); search.setFilter(""); }}><Icon name="close" className="size-5" /></IconButton>
  </>;
}
