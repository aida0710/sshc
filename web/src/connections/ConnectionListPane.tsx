import type { ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import type { HostEntry, Overview } from "../api/config";
import { ConnectionTree, type ConnectionTreeProps, type HostSelection } from "./ConnectionTree";
import type { ConnectionDrag } from "./useConnectionDrag";
import { Button } from "../ui/surface";
import { workspaceListPane } from "../ui/workspaceLayout";

// noticesOverList は、一覧の上に注意を並べる枠。注意の部品が何も出さないときは、余白も出さない。
const noticesOverList = "flex flex-col gap-2 px-3.5 pb-2 empty:hidden";

export function ConnectionListPane({
  compact = false,
  oneColumn = compact,
  overview,
  selection,
  invalidLocation,
  onDismissInvalidLocation,
  onSelect,
  drag,
  resizeHandle = null,
  treeOptions = {},
  detailOpen = selection !== null,
  listAlone = false,
  startTiles = null,
  notices = null,
}: {
  // compact は、スマホの組み方の一覧（指で押して選ぶ）にするかである。
  compact?: boolean;
  // oneColumn は、一覧と右側を並べず、開いているほうだけを出すかである。
  oneColumn?: boolean;
  overview: Overview;
  selection: HostSelection | null;
  invalidLocation: boolean;
  onDismissInvalidLocation: () => void;
  onSelect: (host: HostEntry) => void;
  drag: ConnectionDrag;
  // resizeHandle sits on the pane's right edge; the page owns the width.
  resizeHandle?: ReactNode;
  // 複数選択とグループの操作。ConnectionTree へそのまま渡す。
  treeOptions?: Omit<ConnectionTreeProps, "overview" | "selected" | "onSelect" | "drag" | "listTop">;
  // oneColumn では、右側（接続先やグループの編集）を開いているあいだ一覧を隠す。
  detailOpen?: boolean;
  // 広い画面で何も開いていないあいだ、一覧がページの幅を全部使う（workspaceColumnsLayout）。
  listAlone?: boolean;
  // startTiles takes the list's place while there is nothing to list.
  startTiles?: ReactNode;
  // notices は、右側の枠を並べないスマホで、一覧の上に出す注意。
  notices?: ReactNode;
}) {
  const t = useTranslate();
  return (
  <div className={workspaceListPane(oneColumn, detailOpen, { listAlone })}>
    {resizeHandle}
    <div className="min-h-0 flex-1">
      {startTiles !== null ? (
        <div className="flex h-full flex-col overflow-y-auto pb-(--mobile-navigation-inset)">
          <div className={`${noticesOverList} pt-3.5`}>{notices}</div>
          <div className="flex flex-1 px-5">{startTiles}</div>
        </div>
      ) : invalidLocation ? (
        <section className="m-3.5 flex flex-col gap-2 rounded-inset bg-well p-3 text-sm" role="status">
          <p className="font-medium">{t("browser.invalidUrl")}</p>
          <Button
            className="min-h-10 self-start md:min-h-0"
            onClick={onDismissInvalidLocation}
          >
            {t("browser.backToServers")}
          </Button>
        </section>
      ) : (
        <ConnectionTree
          overview={overview}
          selected={selection}
          onSelect={onSelect}
          drag={drag}
          compact={compact}
          listTop={<div className={noticesOverList}>{notices}</div>}
          {...treeOptions}
        />
      )}
    </div>
  </div>
  );
}
