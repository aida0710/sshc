import { runTargetName } from "../api/runTargetNames";
import { sftpSortColumns, type SFTPSort, type SFTPSortState } from "./sftpEntrySort";
import { isLocalPath, localHostAlias } from "./localHost";
import { blankPane, maxPanes, maxTabsPerPane, paneOf, type SFTPEntryView, type SFTPPane, type SFTPTab } from "./sftpPanes";
import { clampSplitRatio, evenSplitRatio } from "../ui/SplitResizeHandle";
import { keepMachineStateJSON, readMachineStateJSON } from "../settings/machineState";
import { localStorageKeys } from "../ui/browserStorageKeys";
import type { StoredValue } from "../ui/useStoredValue";
import { newIdentifier } from "../ui/randomIdentifier";

type StoredTab = { alias: string; path: string; sortKey: SFTPSort; sortDirection: SFTPSortState["direction"]; view: SFTPEntryView };
type StoredPane = { tabs: StoredTab[]; activeIndex: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function restoredSort(value: Record<string, unknown>): SFTPSortState {
  const key = typeof value.sortKey === "string" && sftpSortColumns.includes(value.sortKey as SFTPSort)
    ? value.sortKey as SFTPSort
    : "name";
  const direction = value.sortDirection === "descending" ? "descending" : "ascending";
  return { key, direction };
}

function restoreTab(value: unknown): SFTPTab[] {
  if (!isRecord(value)) return [];
  const alias = typeof value.alias === "string" ? value.alias : "";
  const path = typeof value.path === "string" &&
    (alias === localHostAlias ? isLocalPath(value.path) : value.path.startsWith("/")) ? value.path : "";
  return [{ id: newIdentifier(), alias, path, sort: restoredSort(value), view: value.view === "grid" ? "grid" : "list" }];
}

function restoreActiveId(value: unknown, tabs: SFTPTab[]): string {
  const index = typeof value === "number" && Number.isInteger(value) && value >= 0 && value < tabs.length ? value : 0;
  return tabs[index]?.id ?? "";
}

// A pane with no usable tab is left out, just as a pane disappears when its
// last tab leaves.
function restorePane(value: unknown): SFTPPane[] {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return [];
  const tabs = value.tabs.flatMap(restoreTab).slice(0, maxTabsPerPane);
  return tabs.length === 0 ? [] : [paneOf(tabs, restoreActiveId(value.activeIndex, tabs))];
}

// このマシンの SFTP のタブは sftpPanes に残す。リモートセッションのタブは、そのエンジンの接続先とフォルダを指すので、
// エンジンごとに分け、今の接続名で sftpPanesByRunTarget に残す。
function storedPanesByName(): Record<string, unknown> {
  const byName = readMachineStateJSON("sftpPanesByRunTarget", {});
  return isRecord(byName) ? byName : {};
}

function storedPanesOf(runTarget: string | null): unknown {
  return runTarget === null ? readMachineStateJSON("sftpPanes", []) : storedPanesByName()[runTargetName(runTarget)] ?? [];
}

export function restorePanes(runTarget: string | null): SFTPPane[] {
  const stored = storedPanesOf(runTarget);
  const panes = Array.isArray(stored) ? stored.flatMap(restorePane).slice(0, maxPanes) : [];
  return panes.length === 0 ? [blankPane()] : panes;
}

function storedPane(pane: SFTPPane): StoredPane {
  const activeIndex = pane.tabs.findIndex((tab) => tab.id === pane.activeId);
  return {
    tabs: pane.tabs.map(({ alias, path, sort, view }) => ({ alias, path, sortKey: sort.key, sortDirection: sort.direction, view })),
    activeIndex: Math.max(activeIndex, 0),
  };
}

export function rememberPanes(runTarget: string | null, panes: SFTPPane[]): void {
  if (runTarget === null) {
    keepMachineStateJSON("sftpPanes", panes.map(storedPane));
    return;
  }
  keepMachineStateJSON("sftpPanesByRunTarget", { ...storedPanesByName(), [runTargetName(runTarget)]: panes.map(storedPane) });
}

// keepRenamedPanes は、前の接続名 from で残したタブを、今の接続名 to のものにする。
export function keepRenamedPanes(from: string, to: string): void {
  const { [from]: panes, ...others } = storedPanesByName();
  if (panes !== undefined) keepMachineStateJSON("sftpPanesByRunTarget", { ...others, [to]: panes });
}

// sftpSplitRatio is the left pane's share of a split workspace, which each browser keeps for its own screen.
export const sftpSplitRatio: StoredValue<number> = {
  key: localStorageKeys.sftpSplitRatio,
  fallback: evenSplitRatio,
  parse: (stored) => stored === null ? evenSplitRatio : clampSplitRatio(Number(stored)),
};
