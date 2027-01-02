import { useSftpTransferManager } from "../sftp/useSftpTransferManager";
import type { PaneEdge } from "../splitView/layout";
import { SplitGroupList } from "../splitView/SplitGroupList";
import type { SplitViewController } from "../splitView/useSplitView";
import { useSplitReleaseDrop } from "../splitView/useSplitReleaseDrop";
import { dropTargetLook } from "../ui/dragAndDropLook";
import { useBindings } from "../keyconfig/presets";
import { shortcutLabel } from "../keyconfig/shortcutLabel";
import {
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { WorkspaceTree } from "../terminal/WorkspaceTree";
import type { TerminalWorkspacesState } from "../terminal/useTerminalWorkspaces";
import { UpdateBadge } from "./UpdateBadge";
import { RunTargetSwitcher } from "./RunTargetSwitcher";
import type { DirectDestinationActions } from "./useDirectDestinationActions";
import type { RunTargetLink } from "../terminal/useRunTargetLink";
import type { RunTargetsState } from "../terminal/useRunTargets";
import { Icon, type IconName } from "../ui/icons";
import { BrandMark } from "../ui/BrandMark";
import { useTranslate } from "../i18n/context";
import { ColumnResizeHandle } from "../ui/ColumnResizeHandle";
import { noticePosition } from "../ui/noticePositionPrototype";
import { useNoticeStacks } from "../ui/toastStack";
import { noticeStackProps } from "../ui/useDismissibleLayer";
import type { MessageKey } from "../i18n/messages";
import { sectionPath, type Section } from "../routing/sectionRoute";
import type { TerminalSessionsState } from "../terminal/sessions";
import type { HostEntry, HostIdentity } from "../api/config";
import type { UnreadSessions } from "../terminal/terminalNotifications";
import type { SeenProgramStatus } from "../terminal/programStatus";
import { navigationWidth } from "./navigationLayout";
import type { RunTargetActivitySource } from "../terminal/sessionActivity";
import type { ActivitySelection } from "../terminal/SessionActivityList";
import type { SessionRowReveal } from "../terminal/useRevealSessionRow";
import type { SessionShortcutRequest } from "./useAppShortcuts";

// A phone reaches the other sections and Menu from the bar at the bottom (MobileNavigation), so its
// navigation links only Home: the way back to that bar from a terminal, whose own top bar takes its place.
// The sessions get the height the other links took.
const phoneSections: Section[] = ["Home"];

export function AppNavigation({
  navigationRef,
  navigationId,
  version,
  state,
  navigationOpen,
  drawerOpen,
  mobileLayout = false,
  hidden = false,
  settingsSidebar = null,
  desktopWidth,
  onDesktopWidthChange,
  startSections,
  section,
  sectionIcons,
  sectionLabels,
  onNavigate,
  terminalSessions,
  terminalWorkspaces,
  runTargets,
  runTargetLink,
  activeSessionId,
  unreadBySession,
  seenProgramStatus,
  onShowSession,
  splitView,
  onShowSplitGroup,
  onShowTerminal,
  canSplitSession,
  splitLacksRoom,
  onSplitSession,
  onDuplicateSession,
  onOpenShell,
  aliases = [],
  hosts = [],
  engineChoices,
  onOpenConnectionSettings,
  onConnect,
  directDestination,
  onOpenCommandPalette,
  sessionShortcut = null,
  activitySources,
  onShowSessionOnRunTarget,
  revealSession = null,
}: {
  navigationRef?: RefObject<HTMLElement | null>;
  navigationId: string;
  version: string;
  state: string;
  navigationOpen: boolean;
  // drawerOpen は、スマホの組み方で、ナビゲーションを画面の上に引き出しているか。左に固定しているときは false。
  drawerOpen: boolean;
  mobileLayout?: boolean;
  // hidden は、PC でサイドバーを閉じているか。閉じても、ダイアログを開けるように中身は残す。
  hidden?: boolean;
  // settingsSidebar は、設定を開いているあいだ、セッションの一覧の代わりに出すもの（SettingsSidebar）。
  settingsSidebar?: ReactNode;
  desktopWidth: number;
  onDesktopWidthChange: (width: number) => void;
  startSections: Section[];
  section: Section | null;
  sectionIcons: Record<Section, IconName>;
  sectionLabels: Record<Section, MessageKey>;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, name: Section) => void;
  terminalSessions: TerminalSessionsState;
  terminalWorkspaces: TerminalWorkspacesState;
  runTargets: RunTargetsState;
  runTargetLink: RunTargetLink;
  activeSessionId: string | null;
  unreadBySession: UnreadSessions;
  seenProgramStatus: SeenProgramStatus;
  onShowSession: (id: string) => void;
  splitView: SplitViewController;
  onShowSplitGroup: (number: number) => void;
  // onShowTerminal shows the terminal area, for the remote session switcher to point at a refusal shown there.
  onShowTerminal: () => void;
  canSplitSession?: (id: string, edge: PaneEdge) => boolean;
  // splitLacksRoom は、セッションの行の［…］で分割の項目を押せない理由が、分割表示の広さかどうかである。
  splitLacksRoom?: (id: string, edge: PaneEdge) => boolean;
  onSplitSession?: (id: string, edge: PaneEdge) => void;
  onDuplicateSession: (id: string) => void;
  onOpenShell: (workspaceId: string) => void;
  aliases?: string[];
  hosts?: HostEntry[];
  // engineChoices are this machine's own connections: an engine is added to this machine's engine, which reaches it
  // with this machine's SSH configuration, whatever engine the screens work with.
  engineChoices: { aliases: string[]; hosts: HostEntry[] };
  // onOpenConnectionSettings は、リモートセッションの接続先（このマシンの Connections）の設定を開く。
  onOpenConnectionSettings: (identity: HostIdentity) => void;
  onConnect?: (alias: string, workspaceId: string) => void;
  directDestination?: DirectDestinationActions | undefined;
  onOpenCommandPalette: () => void;
  // sessionShortcut is the last new session or close session shortcut, for the session list to answer.
  sessionShortcut?: SessionShortcutRequest | null;
  // activitySources と onShowSessionOnRunTarget は、セッションの一覧の状態ごとの並びが使う（WorkspaceTree）。
  activitySources?: readonly RunTargetActivitySource[];
  onShowSessionOnRunTarget?: (selection: ActivitySelection) => void;
  // revealSession は、セッションの履歴の戻る・進むで着いたセッション。その行を一覧の見える位置へ送る。
  revealSession?: SessionRowReveal | null;
}) {
  const sftpTransferManager = useSftpTransferManager();
  const t = useTranslate();
  const splitRelease = useSplitReleaseDrop(splitView);
  const shortcuts = useBindings();
  const transfers = useSyncExternalStore(sftpTransferManager.subscribe, sftpTransferManager.getSnapshot);
  const activeTransfers = transfers.filter((job) =>
    ["queued", "running", "paused", "reattach", "needs_overwrite"].includes(job.status),
  ).length;
  const navigationLink = (name: Section) => (
    <NavigationLink
      name={name}
      section={section}
      sectionIcons={sectionIcons}
      sectionLabels={sectionLabels}
      onNavigate={onNavigate}
      attention={name === "Files" && activeTransfers > 0}
      attentionLabel={name === "Files" && activeTransfers > 0 ? t("sftp.activeTransfers", { count: activeTransfers }) : undefined}
    />
  );
  return (
    <nav
      ref={navigationRef}
      id={navigationId}
      aria-label={t("shell.primaryNavigation")}
      aria-hidden={mobileLayout && !navigationOpen ? true : undefined}
      inert={mobileLayout ? !navigationOpen : hidden}
      data-navigation-open={navigationOpen}
      data-app-navigation
      {...splitRelease.dropProps}
      // スマホの引き出す位置と開閉の動きは index.css、PC の面と開閉の動きは navigation.css が決める。
      className="fixed inset-y-0 left-0 z-30 flex min-h-0 w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden bg-sidebar px-2.5 pb-3 pt-3.5 desktop-layout:on-page-ground md:relative md:inset-auto md:z-auto md:flex md:w-auto md:max-w-none"
    >
      {/* 設定の一覧に替わっているあいだも外さず、見えなくするだけにする。セッションを作る・閉じるダイアログはここから開き、
          一覧のスクロールの位置も戻ったときに残る。 */}
      <div className={`contents ${settingsSidebar === null ? "" : "invisible"}`} inert={settingsSidebar !== null}>
      <div data-navigation-heading className="mb-1.5 shrink-0">
        {/* loading-line-exempt: 画面に出さず、読み上げだけに伝える状態の文。 */}
        <p role="status" data-session-status className="sr-only">
          {state === "ready" ? t("shell.active", { version }) : t("shell.starting")}
        </p>
        <UpdateBadge
          onNavigate={(event) => onNavigate(event, "About")}
          showsProgressDialog={section !== "About"}
          current={version}
          enabled={state === "ready" || state === "locked"}
          leading={(
            <>
              <BrandMark className="h-6 w-6" />
              <h1 className="text-sm font-semibold text-ink">{t("shell.title")}</h1>
              {/* The version sits at the right edge, as in the design. */}
              <span aria-hidden="true" className="grow" />
            </>
          )}
          indicator={(
            <span
              aria-hidden="true"
              data-session-status-badge
              title={state === "ready" ? t("shell.active", { version }) : t("shell.starting")}
              className={`size-1.5 shrink-0 rounded-full shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-live)_14%,transparent)] ${
                state === "ready" ? "bg-live" : "bg-ink-faint"
              }`}
            />
          )}
        />
      </div>

      <button
        type="button"
        onClick={onOpenCommandPalette}
        title={`${t("palette.open")} (${shortcuts.palette.map(shortcutLabel).join(" / ")})`}
        className="mb-2.5 flex h-10 shrink-0 items-center gap-2 rounded-lg bg-well px-2 text-ui text-ink-faint transition-colors hover:text-ink md:h-8"
      >
        <Icon name="search" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">{t("palette.open")}</span>
        <kbd aria-hidden="true" className="hidden shrink-0 font-mono text-2xs text-ink-faint desktop-layout:block">{shortcuts.palette.slice(0, 1).map(shortcutLabel)}</kbd>
      </button>

      <div className="shrink-0">
        <ul aria-label={t("shell.navStart")} className="flex flex-col gap-0.5">
          {(mobileLayout ? phoneSections : startSections).map((name) => (
            <li key={name}>{navigationLink(name)}</li>
          ))}
        </ul>
      </div>

      {mobileLayout ? null : (
        <div className="mt-0.5 shrink-0">
          {navigationLink("Menu")}
        </div>
      )}

      {/* The Workspaces heading and the workspace's name under it stick to the top of this list (see
          WorkspaceTree). The scroll padding is their height, so a row brought into view by the keyboard stops
          below them rather than under them. */}
      <div data-navigation-scroll className="min-h-0 flex-1 scroll-pt-[72px] overflow-y-auto pr-0.5 md:scroll-pt-[60px]">
        <SplitGroupList groups={splitView.groups} sessions={terminalSessions.sessions}
          selected={section === "Terminal" ? splitView.activeGroupNumber : null}
          unreadBySession={unreadBySession}
          seenProgramStatus={seenProgramStatus}
          onSelect={onShowSplitGroup}
          onSelectSession={onShowSession}
          onDissolve={(number) => splitView.dispatch({ type: "dissolve-group", number })} />
        <WorkspaceTree
          workspaces={terminalWorkspaces}
          terminalSessions={terminalSessions}
          sessions={terminalSessions.sessions}
          selected={section === "Terminal" ? activeSessionId : null}
          unreadBySession={unreadBySession}
          seenProgramStatus={seenProgramStatus}
          onSelect={onShowSession}
          splitGroupBySession={splitView.groupBySession}
          {...(canSplitSession === undefined ? {} : { canSplitSession })}
          {...(splitLacksRoom === undefined ? {} : { splitLacksRoom })}
          {...(onSplitSession === undefined ? {} : { onSplitSession })}
          onRemoveSessionFromSplit={splitView.removeFromSplit}
          onDuplicate={onDuplicateSession}
          onOpenShell={onOpenShell}
          aliases={aliases}
          hosts={hosts}
          {...(onConnect === undefined ? {} : { onConnect })}
          directDestination={directDestination}
          runTarget={runTargets.selected}
          loading={runTargetLink.phase !== "ready" && runTargetLink.phase !== "refused"}
          sessionShortcut={sessionShortcut}
          revealSession={revealSession}
          {...(activitySources === undefined ? {} : { activitySources })}
          {...(onShowSessionOnRunTarget === undefined ? {} : { onShowSessionOnRunTarget })}
        />
      </div>

      {drawerOpen ? <NavigationNoticeStack /> : null}

      <div className="shrink-0">
        <RunTargetSwitcher targets={runTargets} link={runTargetLink} aliases={engineChoices.aliases} hosts={engineChoices.hosts} onShowTerminal={onShowTerminal} onOpenConnectionSettings={onOpenConnectionSettings} />
      </div>
      </div>
      {settingsSidebar}

      <NavigationResizeHandle width={desktopWidth} onWidthChange={onDesktopWidthChange} />
      {/* 分割表示からつかんだセッションを、ここへ落とせば外れると示す。行の上に重ねて出し、行の位置を変えない。
          つかんだ行が動くと、ブラウザがドラッグをやめる。落としたものは下の行が受け取るので、ポインタは通す。 */}
      {splitRelease.accepts ? (
        <div data-split-release-target className={`pointer-events-none absolute inset-0 z-30 rounded-lg ${dropTargetLook({ accepts: true, over: splitRelease.over })}`}>
          <p role="status" className="absolute inset-x-2 bottom-2 rounded-md bg-toolbar px-2 py-1 text-xs text-ink-muted">{t("splitView.releaseHint")}</p>
        </div>
      ) : null}
    </nav>
  );
}

// NavigationNoticeStack は、引き出したナビゲーションの中で、操作の付いた通知を並べる場所である。一覧と
// リモートセッションの欄の間に場所を取るので、どちらも覆わない。新しい通知をいちばん下に足し、いつも同じ高さに出す。
// 一覧の高さを半分は残すので、それを超えて並んだ古い通知は、上から隠れる。
function NavigationNoticeStack() {
  const { offerNavigation } = useNoticeStacks();
  return (
    <div
      ref={offerNavigation}
      role="status"
      {...noticeStackProps}
      hidden={noticePosition !== "navigation"}
      className="-mx-2.5 flex max-h-1/2 shrink-0 flex-col justify-end gap-2 overflow-hidden not-empty:pt-2 not-empty:pb-3 px-2.5 [--notice-text-room:7rem]"
    />
  );
}

export function NavigationResizeHandle({
  width,
  onWidthChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const t = useTranslate();
  return (
    <ColumnResizeHandle
      label={t("shell.navigationResize")}
      width={width}
      minimum={navigationWidth.minimum}
      maximum={navigationWidth.maximum}
      onWidthChange={onWidthChange}
    />
  );
}

function NavigationLink({
  name,
  section,
  sectionIcons,
  sectionLabels,
  onNavigate,
  attention = false,
  attentionLabel,
}: {
  name: Section;
  section: Section | null;
  sectionIcons: Record<Section, IconName>;
  sectionLabels: Record<Section, MessageKey>;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, name: Section) => void;
  attention?: boolean;
  attentionLabel?: string | undefined;
}) {
  const t = useTranslate();
  const active = section === name;
  return (
    <a
      href={sectionPath(name)}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        onNavigate(event, name);
      }}
      className={`group relative flex min-h-10 w-full items-center gap-2.5 overflow-hidden rounded-md px-2 text-left text-ui transition-colors md:min-h-[30px] ${
        active
          ? "bg-select-fill text-ink"
          : "text-ink-muted hover:bg-hover hover:text-ink"
      }`}
    >
      <span
        aria-hidden="true"
        className={`grid size-4 shrink-0 place-items-center transition-colors ${
          active ? "text-ink" : "text-ink-muted group-hover:text-ink"
        }`}
      >
        <Icon name={sectionIcons[name]} className="size-4" />
      </span>
      <span className="min-w-0 grow truncate">{t(sectionLabels[name])}</span>
      {attention ? (
        <span
          aria-hidden="true"
          data-sftp-transfer-indicator
          title={attentionLabel}
          className="mr-1 size-1.5 shrink-0 rounded-full bg-notice-ink shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-notice-ink)_12%,transparent)]"
        />
      ) : null}
    </a>
  );
}
