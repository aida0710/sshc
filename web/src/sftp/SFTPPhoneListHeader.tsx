import { useRef, useState } from "react";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { nextSort } from "../ui/tableSort";
import { SFTPEntryViewSwitch } from "./SFTPEntryViewSwitch";
import type { SFTPSort, SFTPSortState } from "./sftpEntrySort";
import { sortColumnLabelKeys } from "./sftpMessageKeys";
import type { SFTPEntryView } from "./sftpPanes";
import { IconButton } from "../ui/IconButton";
import { MenuChoiceItem } from "../ui/MenuItems";
import { MenuPanel } from "../ui/MenuPanel";

function sortArrow({ direction }: SFTPSortState) {
  return direction === "ascending" ? "arrowUp" : "arrowDown";
}

// The head of the list on a phone, which has no table to sort by its columns: the order the rows are in, which opens
// the other orders, how the rows are drawn, and a way to read the folder again.
export function SFTPPhoneListHeader({ sort, columns, onSort, entryView, onEntryViewChange, onRefresh, refreshDisabled }: {
  sort: SFTPSortState;
  columns: readonly SFTPSort[];
  onSort: (key: SFTPSort) => void;
  entryView: SFTPEntryView;
  onEntryViewChange: (view: SFTPEntryView) => void;
  onRefresh: () => void;
  refreshDisabled: boolean;
}) {
  const t = useTranslate();
  const [choosing, setChoosing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <div className="flex shrink-0 items-center justify-between border-b border-line/40 pl-1">
      <button
        ref={trigger}
        type="button"
        aria-label={t("sftp.sortedBy", { column: t(sortColumnLabelKeys[sort.key]) })}
        aria-haspopup="menu"
        aria-expanded={choosing}
        onClick={() => setChoosing(true)}
        className="flex min-h-11 items-center gap-1 rounded-md px-2 text-xs text-ink-muted active:bg-select-fill"
      >
        {t(sortColumnLabelKeys[sort.key])}
        <Icon name={sortArrow(sort)} className="size-3.5 text-accent" />
      </button>
      <div className="flex items-center gap-1">
        <SFTPEntryViewSwitch view={entryView} onChange={onEntryViewChange} touchCompact />
        <IconButton label={t("sftp.refreshDirectory")} size="bar" disabled={refreshDisabled} onClick={onRefresh} className="active:bg-select-fill">
          <Icon name="sync" className="size-4" />
        </IconButton>
      </div>
      {choosing ? (
        <MenuPanel label={t("sftp.sortMenu")} anchorRef={trigger} onClose={() => setChoosing(false)}>
          {columns.map((column) => {
            const nextDirection = nextSort(sort.key, sort.direction, column).direction;
            return (
              <MenuChoiceItem key={column} role="menuitemradio" checked={column === sort.key} checkedMark={sortArrow(sort)}
                label={<>
                  {t(sortColumnLabelKeys[column])}
                  <span className="sr-only">{t(nextDirection === "ascending" ? "table.sortAscending" : "table.sortDescending")}</span>
                </>}
                onSelect={() => { onSort(column); setChoosing(false); }} />
            );
          })}
        </MenuPanel>
      ) : null}
    </div>
  );
}
