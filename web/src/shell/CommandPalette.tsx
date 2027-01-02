import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject, useContext } from "react";
import { shownFilePath } from "../android/shownFilePath";
import type { FileNode, HostEntry, HostIdentity } from "../api/config";
import type { Snippet } from "../snippets/api";
import { useEngineApis } from "./engineApis";
import { snippetSummary } from "../snippets/snippetKind";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { Section } from "../routing/sectionRoute";
import { shortcutLabel } from "../keyconfig/shortcutLabel";
import { Icon } from "../ui/icons";
import type { TerminalSession } from "../api/terminalSessions";
import { SessionEngineContext } from "../terminal/sessionDestination";
import { sessionRowStatusText } from "../terminal/sessionStatus";
import { terminalDisplayTitle, terminalSubtitle } from "../terminal/terminalPresentation";
import { useNumberedDisplayTitle } from "../terminal/sessionNumbersContext";
import { SessionTitle } from "../terminal/SessionTitle";
import type { UnreadSessions } from "../terminal/terminalNotifications";
import { ModalShell } from "../ui/ModalShell";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { PanelState } from "../ui/PanelState";
import { navigateResultsFromKeyboard, revealResult } from "../ui/searchResultKeyboard";
import { hasOnScreenKeyboard, literalTextEntry } from "../ui/softKeyboard";
import { duplicateAliasesOf } from "../connections/connectionBrowser";
import { parseDirectDestination } from "../connections/directDestination";
import { hostRowDestination } from "../connections/hostDestination";
import { hostSearchTexts } from "../connections/hostSearch";
import type { DirectDestinationActions } from "./useDirectDestinationActions";
import { searchPalette } from "./paletteSearch";
import { paletteSections } from "./paletteSections";
import { IconButton } from "../ui/IconButton";
import { usePointerMoved } from "../ui/usePointerMoved";

// A command is something the palette performs, rather than somewhere it goes.
export type PaletteCommand = {
  id: string;
  label: string;
  // detail is a second line, or empty for none.
  detail: string;
  search: string;
  // kind "setting" lists it among the settings; it is an action otherwise.
  kind?: "setting";
  // keys are the shortcuts assigned to it, the first of them shown beside it.
  keys?: readonly string[];
  // onlyWhenSearched は、何か打ったときだけ並べるもの（設定の1項目ずつ）。打つ前の一覧は、全部をスクロールで見られる
  // 数に収める。
  onlyWhenSearched?: boolean;
  run: () => void | Promise<void>;
};

type PaletteItem = {
  id: string;
  kind: "command" | "session" | "host" | "file" | "snippet" | "setting";
  label: string;
  detail: string;
  search: string;
  fallbackSearch?: string;
  action: () => void | Promise<void>;
  host?: HostIdentity;
  keys?: readonly string[] | undefined;
  // session は、開いているセッションの結果に、名前をプログラムの印と一緒に描くために持つ。
  session?: TerminalSession;
  onlyWhenSearched?: boolean | undefined;
};

const kindLabelKeys: Record<PaletteItem["kind"], MessageKey> = {
  command: "palette.kind.command",
  session: "palette.kind.session",
  host: "palette.kind.host",
  file: "palette.kind.file",
  snippet: "palette.kind.snippet",
  setting: "palette.kind.setting",
};

// Enough for every command and page with some connections and sessions before them, so all of them can be reached
// by scrolling; typing narrows it down when there are more.
const maximumShownResults = 100;

function paletteItemOf(command: PaletteCommand): PaletteItem {
  return {
    id: `command:${command.id}`,
    kind: command.kind ?? "command",
    label: command.label,
    detail: command.detail,
    search: `${command.search} ${command.kind === "setting" ? "settings setting 設定" : "command action 実行 コマンド 操作"}`,
    action: command.run,
    keys: command.keys,
    onlyWhenSearched: command.onlyWhenSearched,
  };
}

// connectionFallbackSearch は、接続先の一覧の検索欄と同じ項目（ホスト名とポートも）で、接続先を見つけられるようにする。
// User を書いていない接続先にもローカルのアカウント名が入っているので、1つの語で全部の接続先が見つかることがある。
function connectionFallbackSearch({ identity, group = "", hostName, user, port, patterns }: HostEntry): string {
  const { alias, path } = identity;
  return hostSearchTexts({ alias, path, group, hostName, user, port, patterns }).join(" ");
}

// 同じ設定ファイルを2か所から Include すると、同じ接続先が2回並ぶ。id で選んだ項目を見つけるので、2つ目からは id に
// 何回目かを足して見分ける。
function withDistinctIds(items: readonly PaletteItem[]): PaletteItem[] {
  const shownTimes = new Map<string, number>();
  return items.map((item) => {
    const before = shownTimes.get(item.id) ?? 0;
    shownTimes.set(item.id, before + 1);
    return before === 0 ? item : { ...item, id: `${item.id}:repeat-${before}` };
  });
}

const resultId = (index: number) => `command-palette-option-${index}`;

export function CommandPalette({
  open,
  commands = [],
  laterCommands = [],
  hosts,
  files,
  sessions,
  unreadBySession,
  sectionLabels,
  onClose,
  onConnect,
  onOpenHostSettings,
  onOpenFile,
  onNavigate,
  onOpenSnippet,
  onOpenSession,
  direct,
  returnFocusRef,
}: {
  open: boolean;
  // commands lead the list; laterCommands follow everything else until something is typed, when they are found
  // among the commands. The palette is mostly used to start a connection, which they would otherwise push down.
  commands?: PaletteCommand[];
  laterCommands?: PaletteCommand[];
  hosts: HostEntry[];
  files: FileNode[];
  sessions: TerminalSession[];
  unreadBySession: UnreadSessions;
  sectionLabels: Record<Section, MessageKey>;
  onClose: () => void;
  onConnect: (alias: string) => Promise<void> | void;
  onOpenHostSettings: (identity: HostIdentity) => void;
  onOpenFile: (path: string) => void;
  onNavigate: (section: Section) => void;
  onOpenSnippet: (snippet: Snippet) => void;
  onOpenSession: (id: string) => void;
  // direct lets the search take user@host[:port] as well as find something.
  direct?: DirectDestinationActions | undefined;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const t = useTranslate();
  // 検索するスニペットは、選んでいる sshc エンジン（リモートセッション）のもの。
  const { snippets: snippetsApi } = useEngineApis();
  const sessionEngine = useContext(SessionEngineContext);
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const compact = useMediaQuery(mobileViewportQuery);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  // chosenId は、選んでいる項目の id。空なら先頭を選ぶ。
  const [chosenId, setChosenId] = useState("");
  const pointerMoved = usePointerMoved();
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Forgotten on closing, not on opening: the next opening would first draw, and take a typed character as, the
    // last query.
    if (!open) {
      setQuery("");
      setChosenId("");
      return;
    }
    if (!hasOnScreenKeyboard()) window.requestAnimationFrame(() => input.current?.focus());
    let active = true;
    setLoading(true);
    void snippetsApi.library()
      .then((library) => {
        if (active) setSnippets(library.snippets);
      })
      .catch(() => {
        if (active) setSnippets([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [open, snippetsApi]);

  const duplicateAliases = useMemo(() => duplicateAliasesOf(hosts), [hosts]);
  const items = useMemo<PaletteItem[]>(() => withDistinctIds([
    // Commands lead: typing "new" should reach the action before it reaches a
    // host whose name happens to contain the word.
    ...commands.map(paletteItemOf),
    // Hosts come before open sessions: the palette is mostly used to start a
    // connection, and a session to a host is reachable from the session list.
    ...hosts.map((host) => ({
      id: `host:${host.identity.path}:${host.identity.alias}`,
      kind: "host" as const,
      label: t("palette.connectHost", { alias: host.identity.alias }),
      detail: hostRowDestination(host, { duplicateAlias: duplicateAliases.has(host.identity.alias) }),
      search: `${host.identity.alias} ${host.identity.path} host connect ssh 接続 ホスト`,
      fallbackSearch: connectionFallbackSearch(host),
      action: () => onConnect(host.identity.alias),
      host: host.identity,
    })),
    ...sessions.filter((session) => session.exited === undefined).map((session) => {
      const unread = unreadBySession.has(session.id);
      const status = sessionRowStatusText(t, session, terminalDisplayTitle(session));
      const destination = terminalSubtitle(session, t, sessionEngine);
      return {
        id: `session:${session.id}`,
        kind: "session" as const,
        label: numberedDisplayTitle(session),
        detail: t("terminal.rowDetail", { status, destination }),
        search: `session terminal console pane セッション ターミナル ${unread ? "@unread unread notification 未読 通知" : ""}`,
        action: () => onOpenSession(session.id),
        session,
      };
    }),
    ...files.map((node) => ({
      id: `file:${node.file.path ?? node.file.absolute}`,
      kind: "file" as const,
      label: node.file.path ?? node.file.absolute,
      detail: shownFilePath(node.file.absolute),
      search: `file config ssh 設定ファイル ${node.file.path ?? ""}`,
      action: () => onOpenFile(node.file.path ?? node.file.absolute),
    })),
    ...snippets.map((snippet) => ({
      id: `snippet:${snippet.id}`,
      kind: "snippet" as const,
      label: snippet.name,
      detail: snippetSummary(t, snippet),
      search: `snippet snippets スニペット ${snippet.description ?? ""}`,
      action: () => onOpenSnippet(snippet),
    })),
    ...paletteSections.map(({ section, terms }) => ({
      id: `setting:${section}`,
      kind: "setting" as const,
      label: t(sectionLabels[section]),
      detail: t("palette.openSection"),
      search: `${section} settings setting 設定 ${terms}`,
      action: () => onNavigate(section),
    })),
    ...laterCommands.map(paletteItemOf),
  ]), [commands, laterCommands, duplicateAliases, files, hosts, numberedDisplayTitle, onConnect, onNavigate, onOpenFile, onOpenSession, onOpenSnippet, sectionLabels, sessionEngine, sessions, snippets, t, unreadBySession]);

  // A destination leads the results whatever else it finds: it is only offered when it was typed whole.
  const directItems = useMemo<PaletteItem[]>(() => {
    const destination = direct === undefined ? null : parseDirectDestination(query);
    if (direct === undefined || destination === null) return [];
    const { saveAndConnect } = direct;
    const connect: PaletteItem = {
      id: "direct:connect", kind: "host", search: "",
      label: t("directDestination.connect"),
      detail: t("directDestination.connectDetail"),
      action: () => direct.connect(destination),
    };
    if (saveAndConnect === undefined) return [connect];
    return [connect, {
      id: "direct:save", kind: "host", search: "",
      label: t("directDestination.saveAndConnect"),
      detail: t("directDestination.saveAndConnectDetail", { alias: direct.aliasFor(destination) }),
      action: () => saveAndConnect(destination),
    }];
  }, [direct, query, t]);
  const visible = useMemo(() => {
    const searchable = query.trim() === "" ? items.filter((item) => item.onlyWhenSearched !== true) : items;
    return [
      ...directItems,
      ...searchPalette(searchable.map((item) => ({ ...item, name: item.host?.alias ?? item.label })), query),
    ].slice(0, maximumShownResults);
  }, [directItems, items, query]);

  // 開いているあいだにも、項目は増えたり減ったりする（お知らせに移動、セッション）。番号で覚えると、選んだものとは別の
  // 項目に替わり、Enter でそれを実行する。打つ前の先頭も、一度見せたら id で覚える。選んでいた項目が無くなったら（-1）、
  // 矢印で選び直すまで何も選ばない。
  const selected = chosenId === "" ? 0 : visible.findIndex((item) => item.id === chosenId);
  const firstId = visible[0]?.id ?? "";
  useEffect(() => {
    if (open && chosenId === "") setChosenId(firstId);
  }, [open, chosenId, firstId]);

  if (!open) return null;

  async function choose(item: PaletteItem) {
    onClose();
    await item.action();
  }

  function selectResult(index: number) {
    const item = visible[index];
    if (item !== undefined) setChosenId(item.id);
  }

  // selectPointed は、ポインターを載せた行を選ぶ。打つたびに一覧が替わるので、置いたままのポインターの下に来た行は
  // 選ばない。選ぶと、Enter が打って探したものとは別の行を実行する。
  function selectPointed(index: number) {
    if (pointerMoved()) selectResult(index);
  }

  function navigateResultsByKey(event: KeyboardEvent<HTMLInputElement>) {
    navigateResultsFromKeyboard(event, {
      count: visible.length,
      selected,
      onSelect: (index) => { selectResult(index); revealResult(resultId(index)); },
      onChoose: (index) => { if (visible[index] !== undefined) void choose(visible[index]); },
    });
  }

  return (
    <ModalShell
      labelledBy="command-palette-heading"
      onDismiss={onClose}
      closeOnOutside
      initialFocusRef={input}
      // 検索は打つために開くので、スマホでも入力欄にフォーカスしてキーボードを上げる（ユーザーの判断、2026-12-09）。
      // 開く側（useShellLayers）は、タップの処理の中で描き終える。
      raisesKeyboard
      {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
      placement="palette"
      zIndexClassName="z-palette"
      layout="bands"
      panelClassName="max-h-[72vh] w-full max-w-2xl"
    >
        {/* dialog-heading-exempt: 上の行そのものが検索欄なので、見出しは読み上げだけにする。 */}
        <h2 id="command-palette-heading" className="sr-only">{t("palette.heading")}</h2>
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line pl-3 pr-1 desktop-layout:pr-3">
          <label className="flex h-full min-w-0 flex-1 items-center gap-2">
            <Icon name="search" className="h-4 w-4 text-ink-muted" />
            <span className="sr-only">{t("palette.heading")}</span>
            {/* search-field-exempt: 上の行そのものが欄なので、欄の枠を持たない。 */}
            <input {...literalTextEntry}
              ref={input}
              type="search"
              aria-label={t("palette.heading")}
              aria-controls="command-palette-results"
              aria-activedescendant={visible[selected] === undefined ? undefined : resultId(selected)}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setChosenId(""); }}
              onKeyDown={navigateResultsByKey}
              placeholder={t("palette.placeholder")}
              // The row is the field, and the caret says the focus is in it; the ring of other fields would cross the row's edges.
              className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none! placeholder:text-ink-faint"
            />
          </label>
          {compact ? (
            <IconButton label={t("palette.close")} size="panel" ground="surface" onClick={onClose}>
              <Icon name="close" className="size-4" />
            </IconButton>
          ) : <kbd className="border border-line px-1.5 py-0.5 font-mono text-3xs text-ink-muted">Esc</kbd>}
        </div>
        {/* listbox に入れてよいのは候補だけで、接続先の行には歯車のボタンが並ぶ。一覧は候補を id で持つ。 */}
        <div id="command-palette-results" role="listbox" aria-label={t("palette.results")} aria-owns={visible.map((_, index) => resultId(index)).join(" ")} className="sr-only" />
        <div className="min-h-0 overflow-y-auto p-1.5">
          {visible.map((item, index) => (
            <div key={item.id} className="relative">
              <button
                id={resultId(index)}
                type="button"
                role="option"
                aria-selected={selected === index}
                onMouseMove={() => selectPointed(index)}
                onClick={() => void choose(item)}
                className={`grid w-full grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2.5 py-2 text-left text-sm ${item.host === undefined ? "" : "pr-12"} ${selected === index ? "bg-select-fill" : "hover:bg-hover"}`}
              >
                <span className="row-span-2 font-mono text-3xs text-ink-faint">{t(kindLabelKeys[item.kind])}</span>
                {item.session === undefined
                  ? <span title={item.label} className="col-start-2 truncate font-medium text-ink">{item.label}</span>
                  : <span className="col-start-2 min-w-0"><SessionTitle session={item.session} textClassName="font-medium text-ink" /></span>}
                {/* 接続先の2行目は、終わりのポートやファイルの名前が見えないと、どこが一致したか、同じ接続名のどちらかが分からない
                    ので、切らずに折り返す。 */}
                {item.detail === "" ? null : <span title={item.detail} className={`col-start-2 font-mono text-2xs text-ink-muted ${item.host === undefined ? "truncate" : "[overflow-wrap:anywhere]"}`}>{item.detail}</span>}
                {/* A phone has no keys to press, and its width goes to the name. */}
                {item.keys?.[0] === undefined ? null : (
                  <kbd title={item.keys.map(shortcutLabel).join(" / ")} className="col-start-3 row-span-2 row-start-1 hidden border border-line px-1.5 py-0.5 font-mono text-3xs text-ink-muted desktop-layout:block">{shortcutLabel(item.keys[0])}</kbd>
                )}
              </button>
              {item.host === undefined ? null : (
                <IconButton label={t("palette.openHostSettings", { alias: item.host.alias })} size="large" ground="surface" className="absolute right-1.5 top-1/2 -translate-y-1/2"
                  onMouseMove={() => selectPointed(index)}
                  onClick={() => {
                    const host = item.host;
                    if (host === undefined) return;
                    onClose();
                    onOpenHostSettings(host);
                  }}>
                  <Icon name="settings" className="size-4" />
                </IconButton>
              )}
            </div>
          ))}
          {visible.length === 0 ? (
            <PanelState tone={loading ? "loading" : "empty"} title={loading ? t("palette.loading") : t("palette.empty")} />
          ) : null}
        </div>
        <p className="shrink-0 border-t border-line px-3 py-2 text-2xs text-ink-faint">{t(compact ? "palette.hintCompact" : "palette.hint")}</p>
    </ModalShell>
  );
}

