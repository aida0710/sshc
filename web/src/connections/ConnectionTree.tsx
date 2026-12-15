import { useEffect, useId, useMemo, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { DisclosureChevron } from "../ui/DisclosureChevron";
import type { HostEntry, Notice, Overview } from "../api/config";
import { useTranslate } from "../i18n/context";
import { hostMatchesQuery, normalizeHostQuery } from "./hostSearch";
import { control } from "../ui/form";
import { Icon } from "../ui/icons";
import { useLongPress } from "../ui/useLongPress";
import type { ActionMenuItem } from "../ui/ActionMenu";
import { draggableCursor } from "../ui/dragAndDropLook";
import { identityKey } from "./connectionBrowser";
import type { DragPayload } from "./dragdrop";
import { applySelectionGesture, emptyMultiSelection, keepVisible, type MultiSelection } from "./multiSelection";
import { GroupSheet } from "./GroupSheet";
import { ConnectionRow, type RowColumns } from "./ConnectionRow";
import { resultCountText } from "./resultCount";
import { listGroups, ungroupedCount } from "./groupListing";
import { isImeComposing } from "../ui/imeComposition";
import { belongsToGroup, buildGroupTree, decorateHosts, hasNothingToList, type DecoratedHost } from "./connectionTreeIndex";
import { listedGroups, listSections, sortedForList, type ListSection, type SortOrder } from "./connectionListOrder";
import type { ConnectionDrag } from "./useConnectionDrag";
import type { UnreachedFileDeletionControl } from "./useUnreachedFileDeletion";
import { literalTextEntry } from "../ui/softKeyboard";

export type HostSelection = { path: string; alias: string };

export type Scope =
  | { kind: "all" }
  | { kind: "group"; name: string }
  | { kind: "ungrouped" };

export type ConnectionTreeProps = {
  overview: Overview;
  selected: HostSelection | null;
  onSelect: (host: HostEntry) => void;
  // drag は、板の横のグループの一覧と分け合う。行とグループの見出しはそのグループの上に落とす。
  drag: ConnectionDrag;
  // 以下は複数選択とグループの操作。渡さなければ今までどおり1件ずつ選ぶ一覧になる。
  scope?: Scope;
  onScopeChange?: (scope: Scope) => void;
  // sortOrder を渡すと、並び順を呼び出し側が持つ（まとめて開く順を一覧の順にそろえるため）。
  sortOrder?: SortOrder;
  onSortOrderChange?: (order: SortOrder) => void;
  checked?: MultiSelection;
  onCheckedChange?: (next: MultiSelection) => void;
  // 編集中の下書きがあるあいだは、Shift と Ctrl で選ばせない（選ぶとエディタが入れ替わるため）。
  multiSelectDisabled?: boolean;
  compact?: boolean;
  selectionMode?: boolean;
  onSelectionModeChange?: (on: boolean) => void;
  groupActions?: (name: string) => ActionMenuItem[];
  connectionActions?: (host: HostEntry) => ActionMenuItem[];
  onCreateGroup?: () => void;
  // スマホのグループのシートに出す、フォルダとグループの食い違い（folderNoticesOf）。
  folderNotices?: readonly Notice[];
  onDeclareGroup?: (name: string) => void;
  unreachedFileDeletion?: UnreachedFileDeletionControl;
  topBar?: ReactNode;
  bottomBar?: ReactNode;
  // rowColumns lays each row out in columns, for a list that has the whole width (ConnectionRow).
  rowColumns?: ((host: HostEntry) => RowColumns) | undefined;
};

function hostMatches(item: DecoratedHost, normalizedQuery: string): boolean {
  const host = item.host;
  return hostMatchesQuery({
    alias: host.identity.alias, group: item.group, patterns: host.patterns, tags: item.tags,
    ...(host.hostName === undefined ? {} : { hostName: host.hostName }),
    ...(host.user === undefined ? {} : { user: host.user }),
  }, normalizedQuery);
}

export function ConnectionTree({
  overview,
  selected,
  onSelect,
  drag,
  scope: controlledScope,
  onScopeChange,
  sortOrder: controlledSortOrder,
  onSortOrderChange,
  checked = emptyMultiSelection,
  onCheckedChange,
  multiSelectDisabled = false,
  compact = false,
  selectionMode = false,
  onSelectionModeChange,
  groupActions,
  connectionActions,
  onCreateGroup,
  folderNotices = [],
  onDeclareGroup,
  unreachedFileDeletion,
  topBar = null,
  bottomBar = null,
  rowColumns,
}: ConnectionTreeProps) {
  const t = useTranslate();
  const descriptionIdPrefix = useId();
  const [ownScope, setOwnScope] = useState<Scope>({ kind: "all" });
  const scope = controlledScope ?? ownScope;
  const setScope = onScopeChange ?? setOwnScope;
  const [query, setQuery] = useState("");
  const [ownSortOrder, setOwnSortOrder] = useState<SortOrder>("name");
  const sortOrder = controlledSortOrder ?? ownSortOrder;
  const setSortOrder = onSortOrderChange ?? setOwnSortOrder;
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const longPress = useLongPress();
  const multiSelectable = onCheckedChange !== undefined;

  const decorated = useMemo(() => decorateHosts(overview), [overview]);
  const nothingToList = hasNothingToList(overview);
  const groupTree = useMemo(() => buildGroupTree(overview, decorated), [decorated, overview]);

  const orderedGroups = useMemo(() => listedGroups(groupTree), [groupTree]);
  const declaredGroups = useMemo(() => new Set(orderedGroups.map((group) => group.name)), [orderedGroups]);

  const visible = useMemo(() => {
    const normalizedQuery = normalizeHostQuery(query);
    const scoped = decorated.filter((item) => {
      if (!hostMatches(item, normalizedQuery)) return false;
      if (scope.kind === "all") return true;
      if (scope.kind === "ungrouped") return item.group === "";
      return belongsToGroup(item, scope.name);
    });
    return sortedForList(scoped, sortOrder);
  }, [decorated, query, scope, sortOrder]);

  const resultSections = useMemo<ListSection[]>(
    () => listSections({ items: visible, groups: orderedGroups, scope }),
    [orderedGroups, scope, visible],
  );

  // 範囲選択は、見出しで区切られた画面の上から下への順で数える。
  const visibleOrder = useMemo(() => resultSections.flatMap((section) => section.items.map((item) => item.key)), [resultSections]);

  useEffect(() => {
    if (onCheckedChange === undefined) return;
    const pruned = keepVisible(checked, new Set(visibleOrder));
    if (pruned !== checked) onCheckedChange(pruned);
  }, [checked, onCheckedChange, visibleOrder]);

  useEffect(() => {
    if (onCheckedChange === undefined || checked.keys.size === 0) return;
    const clearOnEscape = (event: KeyboardEvent) => {
      if (isImeComposing(event) || event.key !== "Escape" || event.defaultPrevented) return;
      onCheckedChange(emptyMultiSelection);
      onSelectionModeChange?.(false);
    };
    window.addEventListener("keydown", clearOnEscape);
    return () => window.removeEventListener("keydown", clearOnEscape);
  }, [checked.keys.size, onCheckedChange, onSelectionModeChange]);

  const scopeLabel = scope.kind === "all" ? t("tree.allConnections") : scope.kind === "ungrouped" ? t("tree.ungrouped") : scope.name;
  const openedKey = selected === null ? null : identityKey(selected);

  function dragPayloadFor(item: DecoratedHost): DragPayload {
    if (checked.keys.size >= 2 && checked.keys.has(item.key)) {
      const items = decorated
        .filter((candidate) => checked.keys.has(candidate.key))
        .map((candidate) => ({ path: candidate.host.identity.path, alias: candidate.host.identity.alias, group: candidate.group }));
      return { kind: "connections", items };
    }
    return { kind: "connection", path: item.host.identity.path, alias: item.host.identity.alias, group: item.group };
  }

  function toggleChecked(item: DecoratedHost) {
    if (onCheckedChange === undefined) return;
    onCheckedChange(applySelectionGesture({ current: checked, clicked: item.key, opened: null, visibleOrder, gesture: "toggle" }));
  }

  function clickRow(event: MouseEvent, item: DecoratedHost) {
    if (longPress.consumeClick()) return;
    if (selectionMode) {
      toggleChecked(item);
      return;
    }
    const gesture = event.shiftKey ? "range" : event.metaKey || event.ctrlKey ? "toggle" : null;
    if (gesture !== null && multiSelectable && !multiSelectDisabled) {
      onCheckedChange?.(applySelectionGesture({ current: checked, clicked: item.key, opened: openedKey, visibleOrder, gesture }));
      return;
    }
    // ふつうのクリックは1件だけを開き、それを次の Shift の基点にする。
    onCheckedChange?.({ keys: new Set(), anchor: item.key });
    onSelect(item.host);
  }

  function beginLongPress(event: PointerEvent, item: DecoratedHost) {
    if (!multiSelectable || onSelectionModeChange === undefined) return;
    longPress.start(event, () => {
      onSelectionModeChange(true);
      if (!checked.keys.has(item.key)) toggleChecked(item);
    });
  }

  function renderItem(item: DecoratedHost) {
    const host = item.host;
    const menuKey = `connection:${item.key}`;
    return (
      <ConnectionRow
        key={item.projectionIdentity}
        host={host}
        columns={rowColumns?.(host)}
        os={item.os}
        colour={item.colour}
        tags={item.tags}
        duplicateAlias={item.duplicateAlias}
        descriptionId={`${descriptionIdPrefix}-connection-${item.projectionOrder}`}
        opened={selected?.path === host.identity.path && selected.alias === host.identity.alias}
        chosen={checked.keys.has(item.key)}
        choosing={checked.keys.size > 0 || selectionMode}
        showCheckbox={selectionMode}
        draggable={!drag.movesDisabled && !selectionMode}
        menuItems={selectionMode ? [] : connectionActions?.(host) ?? []}
        menuOpen={openMenu === menuKey}
        onMenuOpenChange={(open) => setOpenMenu(open ? menuKey : null)}
        onClick={(event) => clickRow(event, item)}
        onPointerDown={(event) => beginLongPress(event, item)}
        onPointerEnd={longPress.cancel}
        onDragStart={(event) => drag.startDrag(event, dragPayloadFor(item))}
        onDragEnd={drag.endDrag}
      />
    );
  }

  function renderResultSection(section: ListSection) {
    const name = section.name === "" ? t("tree.ungrouped") : section.name;
    const colour = (overview.metadata.groups ?? []).find((group) => group.name === section.name)?.colour ?? "";
    // 宣言の無いグループは動かせない。スマホにはドラッグが無い。
    const headingDraggable = !compact && !drag.movesDisabled && declaredGroups.has(section.name);
    return (
      <section key={section.name || "ungrouped"} data-connection-group={section.name || "ungrouped"} aria-label={t("tree.groupSection", { name, count: section.items.length })}>
        <header
          draggable={headingDraggable}
          onDragStart={(event) => drag.startDrag(event, { kind: "group", name: section.name })}
          onDragEnd={drag.endDrag}
          className={`sticky top-0 z-[1] flex items-center gap-1.5 bg-sidebar px-3.5 pb-1 pt-2.5 text-xs text-ink-faint ${headingDraggable ? draggableCursor : ""}`}
        >
          <span className="flex shrink-0" style={colour === "" ? undefined : { color: colour }}>
            <Icon name="groups" className="size-[13px]" />
          </span>
          <h3 className="min-w-0 flex-1 truncate font-normal" title={name}>{name}</h3>
        </header>
        {section.items.length === 0 ? null : <ul className="flex flex-col gap-px px-1.5">{section.items.map(renderItem)}</ul>}
      </section>
    );
  }

  return (
    <nav aria-label={t("tree.navLabel")} className="flex h-full min-h-0 flex-col">
      <section className="flex min-h-0 flex-1 flex-col" aria-label={t("tree.resultsLabel")}>
        {nothingToList ? null : <header className="flex shrink-0 flex-col gap-2 px-3.5 pb-2 pt-3.5">
          <button
            type="button"
            onClick={() => setGroupSheetOpen(true)}
            className={`${control} flex min-h-10 items-center gap-2 py-2 text-left xl:hidden`}
          >
            <Icon name="groups" className="size-4 text-ink-faint" />
            <span title={t("tree.groupButton", { name: scopeLabel })} className="min-w-0 flex-1 truncate">{t("tree.groupButton", { name: scopeLabel })}</span>
            <DisclosureChevron expanded={false} className="size-3.5 rotate-90" />
          </button>
          <label className="relative block min-w-0" htmlFor="connection-filter">
            <span className="sr-only">{t("tree.filter")}</span>
            <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint" />
            <input {...literalTextEntry} id="connection-filter" type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder={t("hostSearch.placeholder")} className={`${control} min-h-10 pl-8 md:min-h-0`} />
          </label>
          <div className="flex items-center justify-between gap-3 whitespace-nowrap text-xs text-ink-faint">
            <span role="status">{resultCountText(t, visible.length, decorated.length)}</span>
            <span className="flex items-center gap-2">
              {compact && onSelectionModeChange !== undefined ? (
                <button data-press-shrink=""
                  type="button"
                  aria-pressed={selectionMode}
                  onClick={() => {
                    if (selectionMode) onCheckedChange?.(emptyMultiSelection);
                    onSelectionModeChange(!selectionMode);
                  }}
                  className="min-h-9 rounded-md px-2 text-xs font-medium text-accent hover:bg-hover"
                >
                  {selectionMode ? t("tree.selectDone") : t("tree.select")}
                </button>
              ) : null}
              <label className="flex items-center gap-2">
                <span className="sr-only">{t("tree.sortLabel")}</span>
                <select value={sortOrder} onChange={(event) => setSortOrder(event.currentTarget.value as SortOrder)} className="rounded-sm border-0 bg-transparent py-0.5 text-xs text-ink-faint">
                  <option value="configured">{t("tree.sortConfigured")}</option>
                  <option value="name">{t("tree.sortName")}</option>
                </select>
              </label>
            </span>
          </div>
          {!compact && !drag.movesDisabled ? <p className="sr-only">{t("tree.dragGroupHint")}</p> : null}
        </header>}
        {topBar}
        {visible.length === 0 ? <p role="status" className="p-5 text-sm text-ink-muted">{t(nothingToList ? "tree.nothingYet" : "tree.noMatch")}</p> : <div data-connection-results className={`min-h-0 flex-1 overflow-y-auto ${bottomBar === null ? "pb-[calc(0.5rem+var(--mobile-navigation-inset))] scroll-pb-(--mobile-navigation-inset)" : "pb-2"}`}>{resultSections.map(renderResultSection)}</div>}
        {bottomBar}
      </section>
      {groupSheetOpen ? (
        <GroupSheet
          groups={listGroups(overview)}
          total={decorated.length}
          ungrouped={ungroupedCount(overview)}
          active={scope}
          onChoose={setScope}
          onCreate={onCreateGroup === undefined ? null : () => {
            setGroupSheetOpen(false);
            onCreateGroup();
          }}
          groupActions={(name) => (groupActions?.(name) ?? []).map((item) => ({
            ...item,
            onSelect: () => {
              setGroupSheetOpen(false);
              item.onSelect();
            },
          }))}
          folderNotices={folderNotices}
          {...(compact ? {} : { drag })}
          {...(onDeclareGroup === undefined ? {} : { onDeclare: (name: string) => {
            setGroupSheetOpen(false);
            onDeclareGroup(name);
          } })}
          {...(unreachedFileDeletion === undefined ? {} : { fileDeletion: {
            deletingPath: unreachedFileDeletion.deletingPath,
            request: (path: string) => {
              setGroupSheetOpen(false);
              unreachedFileDeletion.request(path);
            },
          } })}
          onClose={() => setGroupSheetOpen(false)}
        />
      ) : null}
    </nav>
  );
}
