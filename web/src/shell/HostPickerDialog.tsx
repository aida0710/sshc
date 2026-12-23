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
import { activateTabFromKeyboard } from "../ui/tabKeyboard";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { isImeComposing } from "../ui/imeComposition";
import { literalTextEntry } from "../ui/softKeyboard";
import type { DirectDestinationActions } from "./useDirectDestinationActions";
import { useEngineApis } from "./engineApis";
import { IconButton } from "../ui/IconButton";

type HostChoice = { alias: string; group: string; hostName: string; user: string };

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

const noHosts: HostEntry[] = [];
const noLocal: LocalChoice[] = [];

function hostChoices(aliases: string[], hosts: HostEntry[]): HostChoice[] {
  const byAlias = new Map(hosts.map((host) => [host.identity.alias, host]));
  return aliases.map((alias) => {
    const host = byAlias.get(alias);
    return { alias, group: host?.group ?? "", hostName: host?.hostName ?? "", user: host?.user ?? "" };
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
  const [view, setView] = useState<"recent" | "groups">("groups");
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
  const views = recentChoices.length === 0 ? (["groups"] as const) : (["recent", "groups"] as const);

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

  function close() {
    onClose();
    setQuery("");
  }

  const row = ({ key, name, isConnectionName = false, detail, icon, current, label, choose }: RowProps) => (
    <button key={key} type="button" onClick={() => { choose(); setQuery(""); }}
      aria-label={label}
      className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-hover focus:bg-select-fill ${current ? "bg-select-fill" : ""}`}>
      <Icon name={icon} className="size-4 shrink-0 text-accent" />
      <span className="min-w-0 grow">
        <span title={name} className={`block truncate font-medium text-ink ${isConnectionName ? "font-name" : ""}`}>{name}</span>
        <span title={detail} className="block truncate text-xs text-ink-muted">{detail || t("sftp.hostNoDetails")}</span>
      </span>
      {current ? <span className="text-xs text-accent">{t("sftp.hostCurrent")}</span> : null}
    </button>
  );
  const hostRow = (host: HostChoice, detail: string) => row({
    key: host.alias, name: host.alias, isConnectionName: true, detail: detail || host.hostName, icon: "terminal",
    current: host.alias === value, choose: () => onChoose(host.alias),
  });
  const connectDirectly = () => {
    if (direct === undefined || destination === null) return;
    direct.connect(destination);
    setQuery("");
  };
  const localRow = (choice: LocalChoice) => row({
    key: `local:${choice.id}`, name: choice.label, detail: choice.detail, icon: "home",
    current: choice.current === true, label: `${choice.label}, ${choice.detail}`,
    choose: () => onChooseLocal?.(choice.id),
  });

  return (
    <ModalShell
      open={open}
      labelledBy="host-picker-heading"
      onDismiss={close}
      closeOnOutside
      initialFocusRef={focusFirst === "close" ? closeButton : search}
      {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
      placement="palette"
      panelClassName="flex max-h-[76vh] w-full max-w-xl flex-col overflow-hidden"
    >
      <div className="border-b border-line p-3">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="host-picker-heading" className="font-semibold">{heading}</h2>
          <IconButton ref={closeButton} label={t("sftp.closeHostPicker")} size="panel" onClick={close}>
            <Icon name="close" className="size-4" />
          </IconButton>
        </div>
        <label className="relative block">
          <span className="sr-only">{t("sftp.searchHosts")}</span>
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
          <input {...literalTextEntry}
            ref={search}
            type="search"
            aria-label={t("sftp.searchHosts")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            // Enter takes the first thing offered only for a destination: a search is still being narrowed.
            onKeyDown={(event) => {
              if (event.key === "Enter" && !isImeComposing(event)) connectDirectly();
            }}
            placeholder={t(direct === undefined ? "sftp.searchHostsPlaceholder" : "terminal.newSessionSearch")}
            className="w-full rounded-md border border-control-line bg-control py-2 pl-9 pr-3 text-sm"
          />
        </label>
        {normalized === "" ? (
          <div className="mt-3 flex gap-1 rounded-md bg-toolbar p-1" role="tablist" aria-label={t("sftp.hostViews")}>
            <button
              type="button"
              role="tab"
              aria-selected={view === "recent"}
              tabIndex={view === "recent" ? 0 : -1}
              disabled={recentChoices.length === 0}
              onClick={() => setView("recent")}
              onKeyDown={(event) => activateTabFromKeyboard(event, { index: 0, values: views, onActivate: setView })}
              className={`grow rounded-md px-3 py-1.5 text-sm ${view === "recent" ? "bg-card shadow-card" : "text-ink-muted"}`}
            >
              {t("sftp.recentHosts")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "groups"}
              tabIndex={view === "groups" ? 0 : -1}
              onClick={() => setView("groups")}
              onKeyDown={(event) => activateTabFromKeyboard(event, { index: views.length - 1, values: views, onActivate: setView })}
              className={`grow rounded-md px-3 py-1.5 text-sm ${view === "groups" ? "bg-card shadow-card" : "text-ink-muted"}`}
            >
              {t("sftp.hostGroups")}
            </button>
          </div>
        ) : null}
      </div>
      <div className="min-h-0 overflow-y-auto p-2">
        {direct === undefined || destination === null ? null : (
          <div className={localMatches.length + matches.length === 0 ? "" : "mb-2 border-b border-line pb-2"}>
            {row({
              key: "direct:connect", name: t("directDestination.connect"),
              detail: t("directDestination.connectDetail"), icon: "terminal", current: false, choose: connectDirectly,
            })}
            {direct.saveAndConnect === undefined ? null : row({
              key: "direct:save", name: t("directDestination.saveAndConnect"),
              detail: t("directDestination.saveAndConnectDetail", { alias: direct.aliasFor(destination) }), icon: "plus", current: false,
              choose: () => direct.saveAndConnect?.(destination),
            })}
          </div>
        )}
        {localMatches.length > 0 ? <div className="mb-2 border-b border-line pb-2">{localMatches.map(localRow)}</div> : null}
        {normalized !== "" ? (
          matches.length === 0 && localMatches.length === 0 ? (
            destination === null ? <p className="p-4 text-center text-sm text-ink-muted">{t("sftp.noHostMatches")}</p> : null
          ) : matches.map((host) => hostRow(host, host.group || host.hostName))
        ) : view === "recent" && recentChoices.length > 0 ? (
          <section aria-labelledby="host-picker-recent-heading">
            <h3 id="host-picker-recent-heading" className="px-3 py-2 text-xs font-medium text-ink-muted">{t("sftp.recentHosts")}</h3>
            {recentChoices.map((host) => hostRow(host, t("connection.lastConnected", { at: formatDateTime(host.lastConnectedAt, locale) })))}
          </section>
        ) : (
          [...grouped.entries()].sort(([left], [right]) => compareText(left, right)).map(([group, groupHosts]) => (
            <section key={group || "ungrouped"} aria-label={group || t("sftp.ungroupedHosts")} className="mb-2">
              <h3 className="px-3 py-2 text-xs font-medium text-ink-muted">{group || t("sftp.ungroupedHosts")}</h3>
              {groupHosts.map((host) => hostRow(host, host.hostName))}
            </section>
          ))
        )}
      </div>
    </ModalShell>
  );
}
