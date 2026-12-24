import { useEngineApis } from "../shell/engineApis";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../ui/icons";
import type { HostEntry } from "../api/config";
import type { HostLook } from "../shell/useDeclaredConfig";
import type { NavigationBlocker } from "../routing/useSectionRoute";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { SplitResizeHandle, fitSplitRatio, type SplitMinimum } from "../ui/SplitResizeHandle";
import { useElementWidth } from "../ui/useElementWidth";
import { useCompactViewport } from "../ui/useMediaQuery";
import { Button } from "../ui/surface";
import type { ActionMenuItem } from "../ui/ActionMenu";
import { SFTPPanel, type SFTPTarget } from "./SFTPPanel";
import type { RestoredSFTPLocation } from "./useSFTPBrowser";
import { connectionName } from "./connectionName";
import { localHostAlias } from "./localHost";
import { SFTPCompareDialog } from "./SFTPCompareDialog";
import { SFTPHostPicker } from "./SFTPHostPicker";
import { SFTPTabDropTarget } from "./SFTPTabDropTarget";
import { SFTPTabStrip, tabElementId, tabPanelElementId } from "./SFTPTabStrip";
import { TransferManagerList } from "./TransferManagerList";
import { SFTPCompareTabsDialog } from "./SFTPCompareTabsDialog";
import type { SFTPLocation } from "./sftpLocation";
import { rememberPanes, restorePanes, sftpSplitRatio } from "./sftpPaneStorage";
import { rememberTabsConnectedOnLeaving, wasConnectedOnLeaving } from "./tabsConnectedOnLeaving";
import { useStoredValue } from "../ui/useStoredValue";
import {
  activeTab, addTab, allTabs, blankTab, canSplit, changeTabView, closeTab, findTab, maxTabsPerPane, moveTab, relocateTab, resortTab, selectTab, swapPanes,
  tabsClosable,
  type PaneSide, type SFTPPane, type SFTPTab, type TabDestination,
} from "./sftpPanes";
import { IconButton } from "../ui/IconButton";

// 左右に並べたペインが保つ最小の幅（px、枠を含む）。Local のペインの日本語の絞り込みの行（［＋］、最小の幅の絞り込みの欄、
// ［リスト｜グリッド］）が1行に収まる約294px に余りを足した。接続先のペインは［検索対象］と［このフォルダ配下を検索する］の
// 分だけ行が長く、この幅では［リスト｜グリッド］を次の行へ折り返す（SFTPPanel）。仕切りのドラッグでも、窓を狭めても、
// これより狭くしない。並べるのは作業の領域が useCompactViewport の 680px 以上のときだけなので、2つ分と仕切りは必ず収まる。
const minimumSplitPanePx = 300;
const splitPaneMinimum: SplitMinimum = { first: minimumSplitPanePx, second: minimumSplitPanePx };

// Why closing a tab waits for a confirmation, and what the dialog names.
type CloseTabIntent =
  | { kind: "unsaved"; tabId: string; path: string }
  | { kind: "connected"; tabId: string; alias: string };

function withMembership(tabIds: ReadonlySet<string>, tabId: string, member: boolean): ReadonlySet<string> {
  if (tabIds.has(tabId) === member) return tabIds;
  const next = new Set(tabIds);
  if (member) next.add(tabId);
  else next.delete(tabId);
  return next;
}

// One stable callback per tab, so a panel's effect that depends on it does not
// re-run on every render of the workspace.
function useCallbackPerTab<T>(handle: (tabId: string, value: T) => void) {
  const callbacks = useRef(new Map<string, (value: T) => void>());
  const latest = useRef(handle);
  latest.current = handle;
  const forTab = useCallback((tabId: string) => {
    const existing = callbacks.current.get(tabId);
    if (existing !== undefined) return existing;
    const created = (value: T) => latest.current(tabId, value);
    callbacks.current.set(tabId, created);
    return created;
  }, []);
  const forget = useCallback((tabId: string) => { callbacks.current.delete(tabId); }, []);
  return { forTab, forget };
}

// The workspace lays one or two panes side by side. Each pane has its own tab
// strip; a tab dragged onto a pane moves there, and a tab dragged beside the only
// pane opens the second one. The transfer queue is global to the engine and is
// drawn once below the panes.
//
// On a wide screen one pane and the transfer queue share one rounded card, as the
// pages do. Two panes each get a card, side by side like a split terminal, and the
// transfer queue gets its own card below them.
export function SFTPWorkspace({
  title,
  aliases,
  hostVPN,
  hosts,
  hostLook,
  target = null,
  onTargetHandled = () => undefined,
  onNavigationBlockerChange,
  onNavigateLocation,
  onOpenTerminal,
}: {
  // title is the section name. The tab strips say where each pane is, so it is only read out as the heading.
  title: string;
  aliases: string[];
  // hostVPN は、alias ごとに通るVPNルートの名前である。
  hostVPN?: Map<string, string>;
  hosts?: HostEntry[];
  // hostLook は、何も開いていないペインのカードに出す、接続先の OS と色。
  hostLook?: Map<string, HostLook>;
  target?: SFTPTarget | null;
  onTargetHandled?: (request: number) => void;
  onNavigationBlockerChange?: (blocker: NavigationBlocker | null) => void;
  onNavigateLocation?: (url: string) => void;
  onOpenTerminal?: (alias: string, path: string) => void | Promise<void>;
}) {
  const t = useTranslate();
  // The section is mounted anew for another engine (its key in sections.tsx), so the engine does not change under it.
  const { runTarget } = useEngineApis();
  const [panes, setPanes] = useState<SFTPPane[]>(() => restorePanes(runTarget));
  const [splitRatio, changeSplitRatio] = useStoredValue(sftpSplitRatio);
  // 窓を狭めて保存した比率では最小の幅を割るときは、保存した比率を変えずに、表示する比率だけを最小の幅まで寄せる。
  // 仕切りの値とキーの操作は表示している比率から始めるので、仕切りが比率の基準にする行（2つのペインを並べた行）を測る。
  const paneRow = useRef<HTMLDivElement | null>(null);
  const paneRowWidth = useElementWidth(paneRow);
  const displayedSplitRatio = fitSplitRatio(splitRatio, paneRowWidth, splitPaneMinimum);
  const latestSplitRatio = useRef(displayedSplitRatio);
  latestSplitRatio.current = displayedSplitRatio;
  const [focusedPaneId, setFocusedPaneId] = useState(() => panes[0]?.id ?? "");
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [comparisonLocations, setComparisonLocations] = useState<{ left: SFTPLocation; right: SFTPLocation } | null>(null);
  const [compareTabsOpen, setCompareTabsOpen] = useState(false);
  const [openQueueRequest, setOpenQueueRequest] = useState(0);
  const [hostPickerRequests, setHostPickerRequests] = useState<Record<string, number>>({});
  // newTabRequest opens the connection picker for "+"; the tab is added to paneId once a connection is chosen.
  const [newTabRequest, setNewTabRequest] = useState({ paneId: "", count: 0 });
  const [dirtyTabs, setDirtyTabs] = useState<Map<string, string>>(() => new Map());
  const [connectedTabs, setConnectedTabs] = useState<ReadonlySet<string>>(() => new Set());
  const [closeTabIntent, setCloseTabIntent] = useState<CloseTabIntent | null>(null);
  // The outer element is measured: its width does not change with the padding and border the wide layout
  // adds inside it. Measuring the card itself would flip between the layouts at widths near the threshold.
  const workspaceRoot = useRef<HTMLDivElement | null>(null);
  const compactViewport = useCompactViewport(workspaceRoot);
  // Restoring is a one-shot per tab: once a panel has opened its remembered
  // directory, later navigation inside it must not be pulled back. A tab that held a connection when the person
  // last left the section reopens connected (tabsConnectedOnLeaving.ts).
  const restoring = useRef(new Map<string, RestoredSFTPLocation>(panes.flatMap((pane, paneIndex) => pane.tabs.map((tab, tabIndex) =>
    [tab.id, { alias: tab.alias, path: tab.path, ...(wasConnectedOnLeaving(runTarget, { paneIndex, tabIndex, alias: tab.alias }) ? { connect: true } : {}) }] as const))));
  const blockers = useRef(new Map<string, NavigationBlocker>());
  const visibleSplit = panes.length > 1 && !compactViewport;
  const leftPane = panes[0] ?? null;
  const rightPane = panes[1] ?? null;
  const focusedPane = panes.find((pane) => pane.id === focusedPaneId) ?? leftPane;
  const focusedLocation = focusedPane === null ? null : activeTab(focusedPane);
  const compactTabs = focusedPane === null ? null : { ...focusedPane, tabs: allTabs(panes) };
  // Only folders on screen are compared: a tab holding a connection, or this machine's own disk, which needs none.
  const comparable = (tab: SFTPTab | null) => tab !== null && (tab.alias === localHostAlias || connectedTabs.has(tab.id));
  const comparisonTabs = allTabs(panes).filter(comparable);

  useEffect(() => { rememberPanes(runTarget, panes); }, [runTarget, panes]);

  // Which tabs held a connection is read as the section is taken down. A layout effect's cleanup runs before the
  // panels' own cleanups, which report each of them as no longer connected.
  const shownOnLeaving = useRef({ panes, connectedTabs });
  shownOnLeaving.current = { panes, connectedTabs };
  useLayoutEffect(() => () => rememberTabsConnectedOnLeaving(runTarget, shownOnLeaving.current.panes, shownOnLeaving.current.connectedTabs), [runTarget]);

  useEffect(() => {
    if (draggedTabId !== null && findTab(panes, draggedTabId) === null) setDraggedTabId(null);
  }, [draggedTabId, panes]);

  const publishBlockers = useCallback(() => {
    const active = [...blockers.current.values()];
    onNavigationBlockerChange?.(active.length === 0 ? null : (next) => active.every((blocker) => blocker(next)));
  }, [onNavigationBlockerChange]);

  const blockerReporter = useCallbackPerTab<NavigationBlocker | null>((tabId, blocker) => {
    if (blocker === null) blockers.current.delete(tabId);
    else blockers.current.set(tabId, blocker);
    publishBlockers();
  });

  const dirtyReporter = useCallbackPerTab<string | null>((tabId, path) => {
    setDirtyTabs((current) => {
      if (path === null) {
        if (!current.has(tabId)) return current;
        const next = new Map(current);
        next.delete(tabId);
        return next;
      }
      if (current.get(tabId) === path) return current;
      return new Map(current).set(tabId, path);
    });
  });

  const connectionReporter = useCallbackPerTab<boolean>((tabId, connected) => {
    setConnectedTabs((current) => withMembership(current, tabId, connected));
  });

  function forgetTab(tabId: string) {
    restoring.current.delete(tabId);
    blockers.current.delete(tabId);
    blockerReporter.forget(tabId);
    dirtyReporter.forget(tabId);
    connectionReporter.forget(tabId);
    setConnectedTabs((current) => withMembership(current, tabId, false));
    setHostPickerRequests((current) => {
      if (!(tabId in current)) return current;
      const next = { ...current };
      delete next[tabId];
      return next;
    });
    setDirtyTabs((current) => {
      if (!current.has(tabId)) return current;
      const next = new Map(current);
      next.delete(tabId);
      return next;
    });
  }

  // "+" asks for the connection first, so closing the picker without a choice adds no tab.
  function requestNewTab(pane: SFTPPane) {
    setNewTabRequest((current) => ({ paneId: pane.id, count: current.count + 1 }));
  }

  function openTabWithHost(paneId: string, alias: string) {
    const opened = { ...blankTab(), alias };
    // Without connect, the panel would wait for Connect as a restored tab does.
    restoring.current.set(opened.id, { alias, path: "", connect: true });
    setPanes((current) => addTab(current, paneId, opened));
    setFocusedPaneId(paneId);
  }

  // openSideBySide opens this machine in a new pane on the right, the way two-pane file managers start, so a
  // remote folder and a local one stand side by side with one press.
  function openSideBySide() {
    const first = panes[0];
    if (first === undefined || panes.length > 1 || !canSplit(panes)) return;
    const opened = { ...blankTab(), alias: localHostAlias };
    restoring.current.set(opened.id, { alias: localHostAlias, path: "", connect: true });
    const next = moveTab(addTab(panes, first.id, opened), opened.id, { side: "right" });
    setPanes(next);
    setFocusedPaneId(findTab(next, opened.id)?.pane.id ?? first.id);
  }

  function removeTab(tabId: string) {
    forgetTab(tabId);
    setPanes((current) => closeTab(current, tabId));
  }

  // Unsaved edits are always confirmed: they would be lost. A live connection
  // is confirmed unless Shift was held, the quick way for someone who means it.
  function requestCloseTab(tab: SFTPTab, { skipConfirmation }: { skipConfirmation: boolean }) {
    const dirtyPath = dirtyTabs.get(tab.id);
    if (dirtyPath !== undefined) {
      setCloseTabIntent({ kind: "unsaved", tabId: tab.id, path: `${connectionName(t, tab.alias)}:${dirtyPath}` });
      return;
    }
    if (connectedTabs.has(tab.id) && !skipConfirmation) {
      setCloseTabIntent({ kind: "connected", tabId: tab.id, alias: tab.alias });
      return;
    }
    removeTab(tab.id);
  }

  function chooseTab(pane: SFTPPane, tabId: string) {
    setPanes((current) => selectTab(current, tabId));
    setFocusedPaneId(pane.id);
  }

  // A moved tab is unmounted from one pane and mounted in the other, so the
  // new panel reopens the directory the tab was showing. A tab still waiting
  // for Connect since it was restored keeps waiting; one added with "+" is
  // still connecting and keeps connecting.
  function placeTab(tabId: string, destination: TabDestination) {
    const found = findTab(panes, tabId);
    if (found === null) return;
    const next = moveTab(panes, tabId, destination);
    if (next === panes) return;
    const pending = restoring.current.get(tabId);
    const live = pending === undefined || pending.connect === true;
    restoring.current.set(tabId, { alias: found.tab.alias, path: found.tab.path, connect: live });
    setPanes(next);
    setFocusedPaneId(findTab(next, tabId)?.pane.id ?? next[0]?.id ?? "");
  }

  function moveTabWithKeyboard(tabId: string, side: PaneSide) {
    const found = findTab(panes, tabId);
    if (found === null) return;
    const neighbour = side === "left" ? panes[panes.indexOf(found.pane) - 1] : panes[panes.indexOf(found.pane) + 1];
    if (neighbour !== undefined) placeTab(tabId, { paneId: neighbour.id });
    else if (panes.length === 1) placeTab(tabId, { side });
  }

  function dropTab(pane: SFTPPane, side: PaneSide | null) {
    const tabId = draggedTabId;
    setDraggedTabId(null);
    if (tabId === null) return;
    placeTab(tabId, side === null ? { paneId: pane.id } : { side });
  }

  // A tab reordered within its pane stays mounted, so it keeps its connection and any unsaved edit.
  function reorderTab(pane: SFTPPane, tabId: string, index: number) {
    setPanes((current) => moveTab(current, tabId, { paneId: pane.id, index }));
  }

  function moveTabAlong(tabId: string, offset: -1 | 1) {
    const found = findTab(panes, tabId);
    if (found === null) return;
    const index = found.pane.tabs.findIndex((tab) => tab.id === tabId);
    // The index counts the tabs before the move: one place right is before the tab two places on.
    reorderTab(found.pane, tabId, offset < 0 ? index - 1 : index + 2);
  }

  function dropTabAt(pane: SFTPPane, index: number) {
    const tabId = draggedTabId;
    setDraggedTabId(null);
    if (tabId === null) return;
    if (findTab(panes, tabId)?.pane.id === pane.id) reorderTab(pane, tabId, index);
    else placeTab(tabId, { paneId: pane.id, index });
  }

  // 動かせなかった操作（最小の幅で押した ArrowLeft など）では保存しない。保存すると、窓を広げ直しても元の比率に戻らない。
  // 仕切りはドラッグを始めたときの onRatioChange を離すまで呼ぶので、そのときの displayedSplitRatio ではなく、
  // 最後に描いた比率か、まだ描いていない最後に保存した比率と比べる。
  function resizeSplit(ratio: number) {
    if (ratio === latestSplitRatio.current) return;
    latestSplitRatio.current = ratio;
    changeSplitRatio(ratio);
  }

  // The panes trade places and each keeps its width, so the split looks mirrored.
  function swapPaneSides() {
    setPanes(swapPanes);
    changeSplitRatio(100 - splitRatio);
  }

  function tabActions(pane: SFTPPane, tab: SFTPTab, index: number): ActionMenuItem[] {
    const other = panes.find((candidate) => candidate.id !== pane.id);
    // A tab that leaves its pane is mounted afresh there, which would drop an unsaved edit.
    const leaves = dirtyTabs.has(tab.id) ? { disabled: true, title: t("sftp.tabHasUnsavedEdits") } : {};
    const items: ActionMenuItem[] = [
      { label: t("sftp.moveTabLeft"), disabled: index === 0, onSelect: () => moveTabAlong(tab.id, -1) },
      { label: t("sftp.moveTabRight"), disabled: index === pane.tabs.length - 1, onSelect: () => moveTabAlong(tab.id, 1) },
    ];
    if (other !== undefined) {
      items.push({ label: t("sftp.moveTabToOtherPane"), disabled: other.tabs.length >= maxTabsPerPane, ...leaves, onSelect: () => placeTab(tab.id, { paneId: other.id }) });
      items.push({ label: t("sftp.swapPanes"), onSelect: swapPaneSides });
    } else if (canSplit(panes)) {
      items.push({ label: t("sftp.dropTabRight"), ...leaves, onSelect: () => placeTab(tab.id, { side: "right" }) });
    }
    return items;
  }

  const leftLocation = leftPane === null ? null : activeTab(leftPane);
  const rightLocation = rightPane === null ? null : activeTab(rightPane);

  // A request from another screen names a host. If every visible pane is
  // local, the selected pane switches to that host before handling the path.
  useEffect(() => {
    const destination = compactViewport ? focusedLocation : leftLocation;
    if (target === null || destination === null || destination.alias !== localHostAlias ||
      (visibleSplit && rightLocation?.alias !== localHostAlias)) return;
    const alias = aliases.includes(target.alias) ? target.alias : "";
    restoring.current.set(destination.id, { alias, path: "" });
    setPanes((current) => relocateTab(current, destination.id, { alias, path: "" }));
    if (!compactViewport && leftPane !== null) setFocusedPaneId(leftPane.id);
  }, [target, leftPane, leftLocation, focusedLocation, rightLocation?.alias, visibleSplit, compactViewport, aliases]);

  const compareReady = comparable(leftLocation) && comparable(rightLocation);

  function selectFileTab(tabId: string) {
    const found = findTab(panes, tabId);
    if (found !== null) chooseTab(found.pane, tabId);
  }

  function requestHostChange(tab: SFTPTab) {
    if (dirtyTabs.has(tab.id)) return;
    selectFileTab(tab.id);
    setHostPickerRequests((current) => ({ ...current, [tab.id]: (current[tab.id] ?? 0) + 1 }));
  }

  function openFileTab() {
    const destination = focusedPane !== null && focusedPane.tabs.length < maxTabsPerPane
      ? focusedPane : panes.find((pane) => pane.tabs.length < maxTabsPerPane);
    if (destination !== undefined && destination !== null) requestNewTab(destination);
  }

  // Two visible panes that both have a connection are compared directly; otherwise the two tabs are chosen first.
  function requestComparison() {
    if (visibleSplit && compareReady && leftLocation !== null && rightLocation !== null) {
      setComparisonLocations({ left: leftLocation, right: rightLocation });
    } else {
      setCompareTabsOpen(true);
    }
  }

  const canCompare = comparisonTabs.length > 1 && comparable(focusedLocation);
  // Compare sits at the end of the last pane's tab strip, the right edge of the workspace.
  const comparisonAction = compactViewport ? null : (
    <div className="my-auto ml-auto flex shrink-0 items-center gap-1.5">
      {panes.length === 1 && canSplit(panes) ? (
        <Button small title={t("sftp.sideBySideHint")} onClick={openSideBySide} className="inline-flex items-center gap-1.5">
          <Icon name="splitView" className="size-3.5" />{t("sftp.sideBySide")}
        </Button>
      ) : null}
      {canCompare ? (
        <Button small aria-label={t("sftp.compare.heading")} title={t("sftp.compare.heading")}
          onClick={requestComparison} className="inline-flex items-center gap-1.5">
          <Icon name="arrowLeftRight" className="size-3.5" />{t("sftp.compare.action")}
        </Button>
      ) : null}
    </div>
  );
  // The transfer queue's card does not clip: its resize grip reaches above its top edge.
  const boardFrame = "rounded-lg border border-line bg-sidebar shadow-pane";
  const boardLook = `overflow-hidden ${boardFrame}`;
  const compactComparisonButton = canCompare ? (
    <IconButton label={t("sftp.compare.heading")} size="barLarge" ground="card"
      onClick={requestComparison}>
      <Icon name="arrowLeftRight" className="size-5" />
    </IconButton>
  ) : null;

  function renderPane(pane: SFTPPane, index: number) {
    const concealed = compactViewport && pane.id !== focusedPane?.id;
    const other = index === 0 ? rightLocation : leftLocation;
    const closable = tabsClosable(pane.tabs, panes.length > 1);
    const dropPlacement = draggedTabId === null || compactViewport ? null
      : panes.length > 1 ? (findTab(panes, draggedTabId)?.pane.id === pane.id ? null : "whole" as const)
        : canSplit(panes) ? "halves" as const : null;
    return (
      <Fragment key={pane.id}>
        {index > 0 && visibleSplit ? (
          <SplitResizeHandle direction="horizontal" look="gap" ratio={displayedSplitRatio} minimum={splitPaneMinimum} label={t("sftp.resizePanes")} onRatioChange={resizeSplit} />
        ) : null}
        <div
          data-sftp-pane={pane.id}
          className={`flex min-h-0 flex-col ${visibleSplit ? boardLook : "min-w-0"}`}
          // flexBasis は行の幅に対する % で、仕切りと隙間の分だけ縮むので、表示する比率でも最小の幅を数px 割る。min-width で止める。
          style={visibleSplit
            ? { flexBasis: `${index === 0 ? displayedSplitRatio : 100 - displayedSplitRatio}%`, minWidth: minimumSplitPanePx }
            : { flexBasis: "100%" }}
          hidden={concealed}
          aria-label={t(index === 0 ? "sftp.firstPane" : "sftp.secondPane")}
          onPointerDown={() => setFocusedPaneId(pane.id)}
          onFocusCapture={() => setFocusedPaneId(pane.id)}
        >
          {compactViewport ? null : <SFTPTabStrip
            pane={pane}
            label={t(index === 0 ? "sftp.primaryTabs" : "sftp.secondaryTabs")}
            closable={closable}
            movable={(tab) => !compactViewport && !dirtyTabs.has(tab.id)}
            onChangeHost={requestHostChange}
            canChangeHost={(tab) => !dirtyTabs.has(tab.id)}
            onSelect={(tabId) => chooseTab(pane, tabId)}
            onClose={requestCloseTab}
            onAdd={() => requestNewTab(pane)}
            onDragStart={setDraggedTabId}
            onDragEnd={() => setDraggedTabId(null)}
            onMove={moveTabWithKeyboard}
            onDropAt={(at) => dropTabAt(pane, at)}
            onReorder={moveTabAlong}
            tabActions={(tab, at) => tabActions(pane, tab, at)}
            trailing={index === panes.length - 1 ? comparisonAction : null}
          />}
          <div data-sftp-pane-content={pane.id} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {pane.tabs.map((tab) => {
              const selected = tab.id === pane.activeId;
              const restored = restoring.current.get(tab.id);
              const ownsTarget = selected && tab.alias !== localHostAlias &&
                (compactViewport ? pane.id === focusedPane?.id : other?.alias === localHostAlias || focusedPane?.id === pane.id);
              return (
                <div
                  key={tab.id}
                  id={tabPanelElementId(tab.id)}
                  role="tabpanel"
                  aria-labelledby={tabElementId(tab.id)}
                  hidden={!selected}
                  className={selected ? "flex min-h-0 min-w-0 flex-1 flex-col" : ""}
                >
                  <SFTPPanel
                    shown={selected && !concealed}
                    aliases={aliases}
                    hostPickerRequest={hostPickerRequests[tab.id] ?? 0}
                    onChooseHost={() => requestHostChange(tab)}
                    {...(hosts === undefined ? {} : { hosts })}
                    {...(hostVPN === undefined ? {} : { hostVPN })}
                    {...(hostLook === undefined ? {} : { hostLook })}
                    target={ownsTarget ? target : null}
                    initialLocation={restored === undefined || restored.alias === "" ? null : restored}
                    initialSort={tab.sort}
                    entryView={tab.view}
                    onEntryViewChange={(view) => setPanes((current) => changeTabView(current, tab.id, view))}
                    showTransfers={false}
                    counterpart={other?.alias && other.path ? { alias: other.alias, path: other.path } : null}
                    onQueueOpen={() => setOpenQueueRequest((current) => current + 1)}
                    {...(selected ? { onNavigationBlockerChange: blockerReporter.forTab(tab.id) } : {})}
                    onDirtyChange={dirtyReporter.forTab(tab.id)}
                    onConnectionChange={connectionReporter.forTab(tab.id)}
                    {...(onNavigateLocation === undefined ? {} : { onNavigateLocation })}
                    {...(onOpenTerminal === undefined ? {} : { onOpenTerminal })}
                    {...(ownsTarget ? { onTargetHandled } : {})}
                    onLocationChange={(alias, path) => {
                      restoring.current.delete(tab.id);
                      setPanes((current) => relocateTab(current, tab.id, { alias, path }));
                    }}
                    onSortChange={(sort) => setPanes((current) => resortTab(current, tab.id, sort))}
                  />
                </div>
              );
            })}
            {dropPlacement === null ? null : (
              <SFTPTabDropTarget placement={dropPlacement} onDrop={(side) => dropTab(pane, side)} />
            )}
          </div>
        </div>
      </Fragment>
    );
  }

  return (
    <div ref={workspaceRoot} className={compactViewport ? "flex h-full min-h-0 flex-col" : "flex h-full min-h-0 flex-col p-2"}>
      <h2 className="sr-only">{title}</h2>
      <section className={`flex min-h-0 min-w-0 flex-1 flex-col ${compactViewport ? "" : visibleSplit ? "gap-2" : boardLook}`} aria-label={t("sftp.tabs")}>
        {compactViewport && compactTabs !== null ? <SFTPTabStrip
          pane={compactTabs} compact label={t("sftp.mobileTabs")} closable={tabsClosable(compactTabs.tabs, false)}
          movable={() => false} addDisabled={panes.every((pane) => pane.tabs.length >= maxTabsPerPane)}
          trailing={compactComparisonButton} onChangeHost={requestHostChange}
          canChangeHost={(tab) => !dirtyTabs.has(tab.id)} onSelect={selectFileTab} onClose={requestCloseTab}
          onAdd={openFileTab} onDragStart={setDraggedTabId} onDragEnd={() => setDraggedTabId(null)} onMove={moveTabWithKeyboard}
        /> : null}
        <div ref={paneRow} className={`flex min-h-0 min-w-0 flex-1 ${visibleSplit ? "gap-0.5" : ""}`}>
          {panes.map(renderPane)}
        </div>
        {/* The queue keeps one place in the tree whatever the layout. Mounted afresh, it would act on the last
            open request again and pop its sheet open on a phone. */}
        <div className={`flex shrink-0 flex-col ${visibleSplit ? boardFrame : ""}`}>
          <TransferManagerList divided={!visibleSplit} openRequest={openQueueRequest} onNavigateLocation={onNavigateLocation} />
        </div>
        {closeTabIntent?.kind === "unsaved" ? (
          <ConfirmDialog
            id="sftp-close-dirty-tab"
            heading={t("sftp.leaveHeading")}
            body={<p className="text-sm text-ink-muted">{t("sftp.leaveBody", { path: closeTabIntent.path })}</p>}
            confirmLabel={t("sftp.leaveDiscard")}
            busyLabel={null}
            cancelLabel={t("sftp.leaveStay")}
            onConfirm={() => {
              setCloseTabIntent(null);
              removeTab(closeTabIntent.tabId);
            }}
            onCancel={() => setCloseTabIntent(null)}
          />
        ) : null}
        {closeTabIntent?.kind === "connected" ? (
          <ConfirmDialog
            id="sftp-close-connected-tab"
            heading={t("sftp.closeConnectedHeading", { host: closeTabIntent.alias })}
            body={<>
              <p className="text-sm text-ink-muted">{t("sftp.closeConnectedBody")}</p>
              <p className="mt-2 text-xs text-ink-faint">{t("sftp.closeConnectedShiftHint")}</p>
            </>}
            confirmLabel={t("sftp.closeConnectedConfirm")}
            busyLabel={null}
            cancelLabel={t("sftp.closeConnectedCancel")}
            onConfirm={() => {
              setCloseTabIntent(null);
              removeTab(closeTabIntent.tabId);
            }}
            onCancel={() => setCloseTabIntent(null)}
          />
        ) : null}
        <SFTPHostPicker aliases={aliases} {...(hosts === undefined ? {} : { hosts })} value="" includeLocal hideTrigger
          compact={compactViewport} openRequest={newTabRequest.count}
          onChange={(alias) => openTabWithHost(newTabRequest.paneId, alias)} />
        {compareTabsOpen ? <SFTPCompareTabsDialog tabs={comparisonTabs} currentTabId={focusedLocation?.id ?? ""}
          onCompare={(left, right) => { setCompareTabsOpen(false); setComparisonLocations({ left, right }); }}
          onDismiss={() => setCompareTabsOpen(false)} /> : null}
        {comparisonLocations !== null ? (
          <SFTPCompareDialog
            left={{ alias: comparisonLocations.left.alias, path: comparisonLocations.left.path || "/" }}
            right={{ alias: comparisonLocations.right.alias, path: comparisonLocations.right.path || "/" }}
            onDismiss={() => setComparisonLocations(null)}
          />
        ) : null}
      </section>
    </div>
  );
}
