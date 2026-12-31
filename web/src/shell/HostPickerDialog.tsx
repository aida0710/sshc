import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { HostEntry } from "../api/config";
import type { RecentConnection } from "../api/recentConnections";
import { useLanguage } from "../i18n/context";
import { hostMatchesQuery, normalizeHostQuery } from "../connections/hostSearch";
import { parseDirectDestination } from "../connections/directDestination";
import { compareText } from "../ui/compareText";
import { Icon } from "../ui/icons";
import { formatDateTime } from "../ui/format";
import { ModalShell } from "../ui/ModalShell";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { navigateResultsFromKeyboard, revealResult } from "../ui/searchResultKeyboard";
import type { DirectDestinationActions } from "./useDirectDestinationActions";
import { useEngineApis } from "./engineApis";
import { DialogHeading } from "../ui/DialogHeading";
import { SearchField } from "../ui/SearchField";
import { SegmentedTabs } from "../ui/SegmentedTabs";

type HostChoice = { alias: string; group: string; hostName: string; user: string; port: string };

// A LocalChoice is pinned above the SSH hosts. SFTP offers the engine's own
// file system; the session list offers local shells, one per profile.
// `current` marks the choice the pane already shows.
export type LocalChoice = { id: string; label: string; detail: string; current?: boolean };

type RowProps = {
  key: string;
  name: string;
  // isConnectionName は、name が接続名か（「直接接続」などの文ではないか）。接続名は名前の字体で出す。
  isConnectionName?: boolean;
  detail: string;
  icon: "home" | "terminal" | "plus";
  current: boolean;
  label?: string;
  choose: () => void;
};

type HostView = "recent" | "groups";

const resultsId = "host-picker-results";
const resultId = (index: number) => `host-picker-result-${index}`;
const viewTabId = (view: HostView) => `host-picker-${view}-tab`;

const noHosts: HostEntry[] = [];
const noLocal: LocalChoice[] = [];

function hostChoices(aliases: string[], hosts: HostEntry[]): HostChoice[] {
  const byAlias = new Map(hosts.map((host) => [host.identity.alias, host]));
  return aliases.map((alias) => {
    const host = byAlias.get(alias);
    return { alias, group: host?.group ?? "", hostName: host?.hostName ?? "", user: host?.user ?? "", port: host?.port ?? "" };
  });
}

// HostPickerDialog is the one place a connection is chosen from: search,
// recently used hosts and the declared groups. SFTP and the session list
// share it so both destinations look and behave the same.
export function HostPickerDialog({
  open,
  heading,
  aliases,
  hosts = noHosts,
  value = "",
  local = noLocal,
  loadRecent: loadRecentOverride,
  initialFocus,
  returnFocusRef,
  direct,
  onChoose,
  onChooseLocal,
  onClose,
}: {
  open: boolean;
  heading: string;
  aliases: string[];
  hosts?: HostEntry[];
  value?: string;
  local?: LocalChoice[];
  // loadRecent は、最近使った接続先を読む。省くと、画面が使う sshc エンジンのもの（useEngineApis）を読む。
  loadRecent?: () => Promise<{ connections: RecentConnection[] }>;
  // initialFocus is where focus lands when the picker opens. Left out, it is the search on a PC and Close on a
  // phone, where focusing the search would raise the keyboard over the list the person came to pick from.
  initialFocus?: "search" | "close";
  returnFocusRef?: RefObject<HTMLElement | null>;
  // direct lets the search take user@host[:port] as well as find a connection. Left out, it only finds one.
  direct?: DirectDestinationActions | undefined;
  onChoose: (alias: string) => void;
  onChooseLocal?: (id: string) => void;
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const { recentConnections } = useEngineApis();
  const loadRecent = useMemo(() => loadRecentOverride ?? (() => recentConnections.recentConnections()), [loadRecentOverride, recentConnections]);
  const [query, setQuery] = useState("");
  // selected は、打って絞り込んだ結果のうち、Enter で開くもの。
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<HostView>("groups");
  const [recent, setRecent] = useState<RecentConnection[]>([]);
  const mobileLayout = useMediaQuery(mobileViewportQuery);
  const focusFirst = initialFocus ?? (mobileLayout ? "close" : "search");
  const search = useRef<HTMLInputElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const available = useMemo(() => hostChoices(aliases, hosts), [aliases, hosts]);
  const byAlias = useMemo(() => new Map(available.map((host) => [host.alias, host])), [available]);
  const normalized = normalizeHostQuery(query);
  const destination = direct === undefined ? null : parseDirectDestination(query);
  const localMatches = local.filter((choice) => normalized === "" ||
    [choice.label, choice.detail, "local"].some((field) => field.toLocaleLowerCase().includes(normalized)));
  const matches = available.filter((host) => hostMatchesQuery(host, normalized));
  const recentChoices = recent.flatMap((item) => {
    const host = byAlias.get(item.alias);
    return host === undefined ? [] : [{ ...host, lastConnectedAt: item.lastConnectedAt }];
  });
  const grouped = useMemo(() => {
    const result = new Map<string, HostChoice[]>();
    for (const host of matches) result.set(host.group, [...(result.get(host.group) ?? []), host]);
    return result;
  }, [matches]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void loadRecent().then((loaded) => {
      if (!active) return;
      setRecent(loaded.connections);
      if (loaded.connections.some((item) => byAlias.has(item.alias))) setView("recent");
    }).catch(() => undefined);
    return () => { active = false; };
  }, [open, loadRecent, byAlias]);

  function searchFor(text: string) {
    setQuery(text);
    setSelected(0);
  }
  function close() {
    onClose();
    searchFor("");
  }

  const hostRow = (host: HostChoice, detail: string): RowProps => ({
    key: host.alias, name: host.alias, isConnectionName: true, detail: detail || host.hostName, icon: "terminal",
    current: host.alias === value, choose: () => onChoose(host.alias),
  });
  const connectDirectly = () => {
    if (direct !== undefined && destination !== null) direct.connect(destination);
  };
  const directRows: RowProps[] = direct === undefined || destination === null ? [] : [
    {
      key: "direct:connect", name: t("directDestination.connect"),
      detail: t("directDestination.connectDetail"), icon: "terminal", current: false, choose: connectDirectly,
    },
    ...(direct.saveAndConnect === undefined ? [] : [{
      key: "direct:save", name: t("directDestination.saveAndConnect"),
      detail: t("directDestination.saveAndConnectDetail", { alias: direct.aliasFor(destination) }), icon: "plus" as const, current: false,
      choose: () => direct.saveAndConnect?.(destination),
    }]),
  ];
  const localRows = localMatches.map((choice): RowProps => ({
    key: `local:${choice.id}`, name: choice.label, detail: choice.detail, icon: "home",
    current: choice.current === true, label: `${choice.label}, ${choice.detail}`,
    choose: () => onChooseLocal?.(choice.id),
  }));
  const matchedRows = matches.map((host) => hostRow(host, host.group || host.hostName));
  // 打って絞り込んでいる間だけ、先頭を選んだ状態にする。開いただけの一覧には、まだ選んだものが無い。
  const results = normalized === "" ? [] : [...directRows, ...localRows, ...matchedRows];

  function choose(item: RowProps) {
    item.choose();
    searchFor("");
  }

  const renderRow = (item: RowProps) => {
    const { key, name, isConnectionName = false, detail, icon, current, label } = item;
    const index = results.indexOf(item);
    const highlighted = results.length === 0 ? current : index === selected;
    return (
      <button key={key} type="button" onClick={() => choose(item)}
        id={index < 0 ? undefined : resultId(index)}
        aria-label={label}
        className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-hover focus:bg-select-fill ${highlighted ? "bg-select-fill" : ""}`}>
        <Icon name={icon} className="size-4 shrink-0 text-accent" />
        <span className="min-w-0 grow">
          <span title={name} className={`block truncate font-medium text-ink ${isConnectionName ? "font-name" : ""}`}>{name}</span>
          <span title={detail} className="block truncate text-xs text-ink-muted">{detail || t("sftp.hostNoDetails")}</span>
        </span>
        {current ? <span className="text-xs text-accent">{t("sftp.hostCurrent")}</span> : null}
      </button>
    );
  };

  return (
    <ModalShell
      open={open}
      labelledBy="host-picker-heading"
      onDismiss={close}
      closeOnOutside
      initialFocusRef={focusFirst === "close" ? closeButton : search}
      {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
      placement="palette"
      layout="bands"
      panelClassName="max-h-[76vh] w-full max-w-xl"
    >
      <DialogHeading id="host-picker-heading" placement="band" heading={heading} close={{ onClose: close, ref: closeButton }}>
        <SearchField
          ref={search}
          label={t("sftp.searchHosts")}
          value={query}
          aria-controls={resultsId}
          aria-activedescendant={results[selected] === undefined ? undefined : resultId(selected)}
          onChange={searchFor}
          onKeyDown={(event) => navigateResultsFromKeyboard(event, {
            count: results.length,
            selected,
            onSelect: (index) => { setSelected(index); revealResult(resultId(index)); },
            onChoose: (index) => { if (results[index] !== undefined) choose(results[index]); },
          })}
          placeholder={t(direct === undefined ? "sftp.searchHostsPlaceholder" : "terminal.newSessionSearch")}
        />
        {normalized === "" ? (
          <div className="mt-3">
            <SegmentedTabs stretch label={t("sftp.hostViews")} value={view} onChange={setView} tabId={viewTabId} panelId={resultsId}
              tabs={[
                { value: "recent", label: t("sftp.recentHosts"), disabled: recentChoices.length === 0 },
                { value: "groups", label: t("sftp.hostGroups") },
              ]} />
          </div>
        ) : null}
      </DialogHeading>
      <div id={resultsId} {...(normalized === "" ? { role: "tabpanel", "aria-labelledby": viewTabId(view) } : {})} className="min-h-0 overflow-y-auto p-2">
        {directRows.length === 0 ? null : (
          <div className={localRows.length + matchedRows.length === 0 ? "" : "mb-2 border-b border-line pb-2"}>{directRows.map(renderRow)}</div>
        )}
        {localRows.length > 0 ? <div className="mb-2 border-b border-line pb-2">{localRows.map(renderRow)}</div> : null}
        {normalized !== "" ? (
          matchedRows.length === 0 && localRows.length === 0 ? (
            destination === null ? <p className="p-4 text-center text-sm text-ink-muted">{t("sftp.noHostMatches")}</p> : null
          ) : matchedRows.map(renderRow)
        ) : view === "recent" && recentChoices.length > 0 ? (
          <section aria-labelledby="host-picker-recent-heading">
            <h3 id="host-picker-recent-heading" className="px-3 py-2 text-xs font-medium text-ink-muted">{t("sftp.recentHosts")}</h3>
            {recentChoices.map((host) => renderRow(hostRow(host, t("connection.lastConnected", { at: formatDateTime(host.lastConnectedAt, locale) }))))}
          </section>
        ) : (
          [...grouped.entries()].sort(([left], [right]) => compareText(left, right)).map(([group, groupHosts]) => (
            <section key={group || "ungrouped"} aria-label={group || t("sftp.ungroupedHosts")} className="mb-2">
              <h3 className="px-3 py-2 text-xs font-medium text-ink-muted">{group || t("sftp.ungroupedHosts")}</h3>
              {groupHosts.map((host) => renderRow(hostRow(host, host.hostName)))}
            </section>
          ))
        )}
      </div>
    </ModalShell>
  );
}
