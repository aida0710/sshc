import { useState, type DragEvent } from "react";
import { useTranslate, type Translate } from "../i18n/context";
import { dropTargetLook } from "../ui/dragAndDropLook";
import { control } from "../ui/form";
import { Icon } from "../ui/icons";
import { sameFolder, undeclaredFolderOf, type Folder, type FolderRow, type MoveTarget } from "./organizer";
import { UndeclaredFolderAction } from "./UndeclaredFolderAction";
import type { GroupFromFolder } from "./useGroupFromFolder";

type FolderPaneProps = {
  rows: FolderRow[];
  selected: Folder;
  dragging: boolean;
  onSelect: (folder: Folder) => void;
  onDropInto: (target: MoveTarget) => void;
  // groupNames は宣言したグループの名前。宣言していないフォルダを、同じ名前のグループにできるかを見る。
  groupNames: readonly string[];
  groupFromFolder: GroupFromFolder;
  // groupCreationDisabled は、鍵を移動しているあいだ true にする。グループの作成も鍵の移動も ~/.ssh/config を書き換える。
  groupCreationDisabled: boolean;
};

function labelOf(folder: Folder, t: Translate): string {
  if (folder.kind === "all") return t("keys.folderAll");
  if (folder.kind === "ungrouped") return t("keys.folderUngrouped");
  if (folder.kind === "trash") return t("keys.folderTrash");
  return folder.name;
}

function keyOf(folder: Folder): string {
  return `${folder.kind}:${folder.kind === "group" ? folder.name : ""}`;
}

// FolderPane is the left list of the keys page: every key, each group, the keys outside a group, and the
// trash, with how many rows each shows. Keys dragged from the table can be dropped on a group. Where the
// list has no room beside the table (the keylist container is narrow, as on a phone), it is a select.
// 宣言していないフォルダには［グループとして追加］を添える。選択欄の項目にはボタンを置けないので、幅の狭い一覧では、
// 開いているフォルダの分だけを欄の下に出す。
export function FolderPane({ rows, selected, dragging, onSelect, onDropInto, groupNames, groupFromFolder, groupCreationDisabled }: FolderPaneProps) {
  const t = useTranslate();
  const [over, setOver] = useState("");
  const openUndeclared = undeclaredFolderOf(rows.find((row) => sameFolder(row.folder, selected)));

  function undeclaredFolderAction(folder: string) {
    return <UndeclaredFolderAction folder={folder} groupNames={groupNames} groupFromFolder={groupFromFolder} disabled={groupCreationDisabled} />;
  }

  function acceptDrag(event: DragEvent, key: string) {
    event.preventDefault();
    setOver(key);
  }

  return (
    <nav aria-label={t("keys.foldersLabel")} className="w-full shrink-0 @3xl/keylist:w-[188px]">
      <label className="block @3xl/keylist:hidden">
        <span className="sr-only">{t("keys.folders")}</span>
        <select
          className={control}
          value={keyOf(selected)}
          onChange={(event) => {
            const row = rows.find((candidate) => keyOf(candidate.folder) === event.target.value);
            if (row !== undefined) onSelect(row.folder);
          }}
        >
          {rows.map((row) => (
            <option key={keyOf(row.folder)} value={keyOf(row.folder)}>
              {"　".repeat(Math.max(0, row.depth - 1)) + t("keys.folderOption", { name: labelOf(row.folder, t), count: row.count })}
            </option>
          ))}
        </select>
      </label>
      {openUndeclared === null ? null : <div className="mt-2 @3xl/keylist:hidden">{undeclaredFolderAction(openUndeclared)}</div>}
      <div className="hidden @3xl/keylist:block">
        <h4 className="px-2.5 pb-1.5 text-xs text-ink-faint">{t("keys.folders")}</h4>
        <ul className="flex flex-col gap-0.5">
          {rows.map((row) => {
            const target = row.moveTarget;
            const current = sameFolder(row.folder, selected);
            const key = keyOf(row.folder);
            const trash = row.folder.kind === "trash";
            const undeclared = undeclaredFolderOf(row);
            const indent = { paddingLeft: `${0.625 + row.depth * 0.75}rem` };
            return (
              <li key={key} className={trash ? "mt-1.5" : undefined}>
                <button
                  type="button"
                  aria-label={t("keys.folderRow", { name: labelOf(row.folder, t), count: row.count })}
                  aria-current={current}
                  onClick={() => onSelect(row.folder)}
                  onDragEnter={target === null ? undefined : (event) => acceptDrag(event, key)}
                  onDragOver={target === null ? undefined : (event) => acceptDrag(event, key)}
                  onDragLeave={target === null ? undefined : () => setOver((current) => (current === key ? "" : current))}
                  onDrop={
                    target === null
                      ? undefined
                      : (event) => {
                          event.preventDefault();
                          setOver("");
                          onDropInto(target);
                        }
                  }
                  style={indent}
                  className={`flex min-h-[30px] w-full items-center gap-2 rounded-md pr-2.5 text-left text-ui ${
                    current ? "bg-select-fill text-ink" : "text-ink-muted hover:bg-hover hover:text-ink"
                  } ${dropTargetLook({ accepts: dragging && target !== null, over: over === key })}`}
                >
                  {trash ? <Icon name="delete" className="size-3.5 shrink-0" /> : null}
                  <span title={labelOf(row.folder, t)} className="min-w-0 flex-1 truncate">{labelOf(row.folder, t)}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-ink-faint">{row.count}</span>
                </button>
                {undeclared === null ? null : <div style={indent} className="pb-1.5 pr-2.5 pt-0.5">{undeclaredFolderAction(undeclared)}</div>}
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
