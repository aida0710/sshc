import { useBindings } from "./keyconfig/presets";
import { usePresetLibrarySync } from "./settings/presetLibrary";
import { useScreenPreset, useScreenPresetSettled } from "./settings/screenPreset";
import { useSettingsSync } from "./settings/settingsStore";
import { useTerminalSettings } from "./settings/terminalSettings";
import { settingsPagePath } from "./settings/settingsRoute";
import { useSettingsItemRequest } from "./settings/useSettingsItemRequest";
import { opensInThisPage } from "./ui/linkClick";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { runsInAndroidApp } from "./android/native";
import { type HealthResponse } from "./api/client";
import { vaultApi, type PasswordVaultStatus } from "./api/vault";
import type { SessionState } from "./session/bootstrap";
import { addressesByAlias } from "./connections/connectionAddress";
import { type CreationPrerequisite } from "./connections/createConnectionDraft";
import { LockScreen } from "./secrets/LockScreen";
import { ShownMachineWording, useLanguage } from "./i18n/context";
import { InspectorPane, InspectorToggle } from "./ui/Inspector";
import { PageChromeContext, type PageChrome } from "./ui/pageChrome";
import { useTheme } from "./theme/context";
import { RouteSkeleton } from "./ui/RouteSkeleton";
import { sectionPath, type Section } from "./routing/sectionRoute";
import { connectionFormLocation, connectionLocation } from "./routing/connectionRoute";
import { snippetLocation } from "./routing/snippetRoute";
import { AppHeader } from "./shell/AppHeader";
import { SettingsSidebar } from "./shell/SettingsSidebar";
import { SessionDetailsPane } from "./shell/SessionDetailsPane";
import { SessionDetailsColumnContext, sessionDetailsFitQuery, sessionDetailsShown, type SessionDetailsColumn } from "./terminal/sessionDetailsColumn";
import { useLocationBeforeSettings } from "./shell/useLocationBeforeSettings";
import { AppNavigation } from "./shell/AppNavigation";
import { configApi } from "./api/config";
import { runTargetName } from "./api/runTargetNames";
import { EngineApisProvider, useEngineApisOf } from "./shell/engineApis";
import { useAuthenticationRouteGate } from "./connections/useAuthenticationRouteGate";
import { RemoteSessionFrame, remoteSessionTagRoom } from "./shell/RemoteSessionFrame";
import { hiddenNavigationWidth, navigationShown, navigationWidth } from "./shell/navigationLayout";
import { useColumnWidth } from "./ui/useColumnWidth";
import { useStoredValue } from "./ui/useStoredValue";
import { releaseHeldDrafts } from "./routing/draftsAcrossLock";
import { useSectionRoute } from "./routing/useSectionRoute";
import { refusalOverTerminals } from "./terminal/refusalOverTerminals";
import { useTerminalSessions } from "./terminal/sessions";
import { useForgetClosedComposerDrafts } from "./terminal/useForgetClosedComposerDrafts";
import { useTerminalWorkspaces } from "./terminal/useTerminalWorkspaces";
import { SessionAddressesContext, SessionEngineContext } from "./terminal/sessionDestination";
import { useRunTargetApis } from "./terminal/useRunTargetApis";
import { useSessionProblemToast } from "./terminal/useSessionProblemToast";
import { useRunTargetLink, waitNoticeDelayMs } from "./terminal/useRunTargetLink";
import { useRunTargets } from "./terminal/useRunTargets";
import { useRenamedRunTargets } from "./terminal/useRenamedRunTargets";
import { TransferNotifications } from "./sftp/TransferNotifications";
import { useTransferQueuePolling } from "./sftp/useTransferQueuePolling";
import { localHostAlias } from "./sftp/localHost";
import { useTransferUnloadWarning } from "./sftp/useTransferUnloadWarning";
import { ErrorDiagnosticNotice } from "./shell/ErrorDiagnosticNotice";
import { CommandPalette } from "./shell/CommandPalette";
import { MobileNavigation } from "./shell/MobileNavigation";
import { androidBackStep } from "./shell/androidBack";
import { useNavigationSwipe } from "./shell/useNavigationSwipe";
import { SectionNotices } from "./shell/SectionNotices";
import { usePaletteCommands } from "./shell/usePaletteCommands";
import { setAndroidAppearance } from "./android/native";
import { useOpenNotifiedSession } from "./terminal/useOpenNotifiedSession";
import { useOpenTappedNotification } from "./terminal/useOpenTappedNotification";
import { useProgramWaitSeenReport } from "./terminal/useProgramWaitSeenReport";
import { useBlockedProgramNotifications } from "./terminal/useBlockedProgramNotifications";
import { useTerminalNotifications } from "./terminal/useTerminalNotifications";
import { notificationsComeFromAndroid } from "./ui/browserNotifications";
import { seenOn, useSeenProgramStatus } from "./terminal/useSeenProgramStatus";
import { useSessionListGrouping } from "./terminal/sessionListGrouping";
import { useActivityNeedsAttention, useActivitySources, useSelectedRunTargetActivity } from "./terminal/useSessionActivity";
import { useShowNextWaitingSession } from "./terminal/useShowNextWaitingSession";
import { useSidebarSessionOrder } from "./terminal/useSidebarSessionOrder";
import { useShowSessionOnRunTarget } from "./terminal/useShowSessionOnRunTarget";
import { useClosedSessionCheck } from "./terminal/useClosedSessionCheck";
import { useSessionHistory } from "./terminal/useSessionHistory";
import { useAppSession } from "./session/useAppSession";
import { useUserOperationReport } from "./session/useUserOperationReport";
import { useTerminalWorkspaceController } from "./terminal/useTerminalWorkspaceController";
import { ClosedSessionToasts } from "./terminal/ClosedSessionToasts";
import { SessionClosingContext } from "./terminal/sessionClosingContext";
import { sessionNumbers } from "./terminal/sessionNumbers";
import { SessionNumbersContext } from "./terminal/sessionNumbersContext";
import { DeletionUndoToast } from "./undo/DeletionUndoToast";
import { DeletionUndoContext, UndoneDeletionsContext } from "./undo/deletionUndoContext";
import { useDeletionUndo } from "./undo/useDeletionUndo";
import { mobileViewportQuery, navigationRailQuery, pinnedNavigationQuery, useMediaQuery } from "./ui/useMediaQuery";
import { useAppViewport } from "./ui/useAppViewport";
import { useDelayedFlag } from "./ui/useDelayedFlag";
import { useFieldLetGoOnLeaving } from "./ui/useFieldLetGoOnLeaving";
import { BootstrapErrorScreen, NotFoundSection, SessionEndedScreen, VaultRecheckMark, VaultRecheckOverlay } from "./shell/AppFallbackScreens";
import { navigationId, startSections } from "./shell/sections";
import { useHomeWithoutSessions } from "./shell/useHomeWithoutSessions";
import { KeptSections } from "./shell/KeptSections";
import { useKeptSections } from "./shell/useKeptSections";
import { usePreloadedSectionPages } from "./shell/usePreloadedSectionPages";
import { useFirstScreenReport } from "./android/firstScreen";
import { presentLocationChange } from "./ui/pageMotion";
import { somethingForBackToClose, useBackOwnership } from "./android/backOwnership";
import { useBackGestureMotion } from "./android/backGestureMotion";
import { sectionIcons, sectionLabels } from "./shell/sectionPresentation";
import { keptTerminalUsable, type KeptTerminals } from "./terminal/keptTerminals";
import { TerminalScreen } from "./shell/TerminalScreen";
import { useDeclaredConfigs } from "./shell/useDeclaredConfigs";
import { useDirectDestinationActions } from "./shell/useDirectDestinationActions";
import { useOpeningSize } from "./shell/useOpeningSize";
import { useOSC52Setting } from "./shell/useOSC52Setting";
import { useSectionHandoffs } from "./shell/useSectionHandoffs";
import { useShellLayers } from "./shell/useShellLayers";
import type { AppActionContext, SessionShortcut } from "./shell/appActions";
import { useAppShortcuts, type SessionShortcutRequest } from "./shell/useAppShortcuts";
import { chooseRunTarget, runTargetChoices } from "./shell/runTargetChoice";
import { remoteSessionColorOf, remoteSessionFrameColor } from "./theme/remoteSessionColor";
import { useInterfaceFont } from "./theme/interfaceFont";
import { remoteSessionIndicatorOf } from "./theme/remoteSessionIndicator";
import type { HostIdentity } from "./api/config";
import { paneSessionIds, type PaneEdge } from "./splitView/layout";
import { SplitRequestDialog } from "./splitView/SplitRequestDialog";
import { TerminalRestorePrompt } from "./terminal/TerminalRestorePrompt";
import { useFocusBackAfterInert } from "./ui/useFocusBackAfterInert";
import { Icon } from "./ui/icons";
import { IconButton } from "./ui/IconButton";

type AppProps = {
  bootstrap: () => Promise<SessionState>;
  health: () => Promise<HealthResponse>;
  vault?: () => Promise<PasswordVaultStatus>;
};

// The shell around every section: the session with the engine, the frame
// (header, navigation, inspector, command palette), the terminal sessions that stay
// alive behind the sections, and what one section hands to the next.
export function App({
  bootstrap,
  health,
  vault = vaultApi.passwordVault,
}: AppProps) {
  const { t } = useLanguage();
  useAppViewport();
  useFieldLetGoOnLeaving();
  const mobileLayout = useMediaQuery(mobileViewportQuery);
  const navigationPinned = useMediaQuery(pinnedNavigationQuery);
  const navigationRail = useMediaQuery(navigationRailQuery);
  const shortcuts = useBindings();
  const { resolved: resolvedTheme, scheme } = useTheme();
  const { route, location, navigate, navigateLocation, mayLeaveFor, setNavigationBlocker, hasEntryBefore, currentLocation } =
    useSectionRoute({ present: presentLocationChange });
  const section = route.kind === "section" ? route.section : null;
  const terminalFace = section === "Terminal";
  const session = useAppSession({ bootstrap, health, vault });
  const {
    state,
    vaultRecheck,
    failure,
    vaultExists,
    version,
    requestFailure,
    vaultMigration,
  } = session;
  const keptSections = useKeptSections({ shown: section, setNavigationBlocker });
  // 残した下書きは、ロックを解除して開いた画面にだけ戻す。
  useEffect(() => releaseHeldDrafts, [section]);
  usePreloadedSectionPages(state === "ready");
  // エンジンを替えると、その画面を作り直す。保存していない下書きがあれば、ターミナルへ移るときと同じく先に確かめる。
  const mayChangeEngine = useCallback((afterDiscard: () => void) => mayLeaveFor("Terminal", afterDiscard), [mayLeaveFor]);
  // 状態ごとの並びは、ほかのリモートセッションのセッションも出すので、出しているあいだはそれを短い間隔で読む。
  const sessionListGrouping = useSessionListGrouping();
  const runTargets = useRunTargets({
    translate: t, enabled: state === "ready", localVersion: version, mayChange: mayChangeEngine, otherSessionsShown: sessionListGrouping === "status",
  });
  const handoffs = useSectionHandoffs({ runTarget: runTargets.selected, navigate, navigateLocation });
  // 設定はエンジンが使えるようになってから読む。画面は、選んでいるリモートセッションのエンジンの設定（キー設定の
  // プリセットも）で描く。アプリの枠は設定を待つ（settingsLoaded）ので、既定の幅や表示で先に開かない。
  usePresetLibrarySync(state === "ready");
  const settingsLoaded = useSettingsSync(state === "ready", runTargets.selected);
  useFirstScreenReport(state !== "starting" && (state !== "ready" || (settingsLoaded && runTargets.listed)));
  // The screens work with the engine chosen for the remote session: what the SSH configuration declares, too.
  const engineApis = useEngineApisOf(runTargets.selected, runTargets.vaultUnlock.revision);
  // 設定を書く画面と操作には gatedApis を渡す。
  const { gatedApis, routeQuestion } = useAuthenticationRouteGate(engineApis);
  // リモートセッションに足す sshc エンジンを選ぶ一覧と、リモートセッションの枠の色は、このマシンの接続先を使う。
  const { shown: declared, thisMachine: thisMachineDeclared } = useDeclaredConfigs({
    enabled: state === "ready", section, thisMachine: configApi, shown: engineApis.config,
  });
  useRenamedRunTargets({
    engines: runTargets.engines, knownAliases: thisMachineDeclared.knownAliases,
    readEnginesAgain: runTargets.readAgain, readDeclaredAgain: thisMachineDeclared.readAgain,
  });
  // リモートセッションの枠とラベルの色。その接続先（このマシンの Connections）の色、設定（Appearance。画面が描く
  // リモートセッションのエンジンの設定）の色の順で、どちらも無ければさし色。
  const screenPreset = useScreenPreset();
  useInterfaceFont();
  const remoteFrameColor = runTargets.selected === null
    ? null
    : remoteSessionFrameColor(thisMachineDeclared.hostColour.get(runTargetName(runTargets.selected)), remoteSessionColorOf(screenPreset));
  // リモートセッションを選んでいる間に画面へ出すもの（枠とラベル、ラベルだけ）。選んでいないときと、画面が読む
  // プリセットがまだ決まっていないときは、何も出さない設定と同じ none。何も出さないと選んだ画面に、起動して
  // すぐ枠が出て消えるのを避ける。
  const screenPresetSettled = useScreenPresetSettled();
  const remoteIndicator = runTargets.selected === null || !screenPresetSettled ? "none" : remoteSessionIndicatorOf(screenPreset);
  const [desktopNavigationWidth, resizeDesktopNavigation] = useColumnWidth(navigationWidth);
  const [desktopNavigation, setDesktopNavigation] = useStoredValue(navigationShown);
  const {
    navigationOpen,
    setNavigationOpen,
    closeNavigation,
    navigationPanelRef,
    navigationTriggerRef,
    inspector,
    setInspector,
    inspectorOpen,
    setInspectorOpen,
    inspectorPanelRef,
    inspectorTriggerRef,
    commandPaletteOpen,
    closePalette,
    commandPaletteReturnFocusRef,
    openPalette,
    openPaletteFromNavigation,
  } = useShellLayers({ mobileLayout, ready: state === "ready", section, onBackWithoutLayer: goBackOnAndroid });
  // Home の一番上では、「戻る」でアプリを離れる（backOwnership.ts）。ロック画面など、区画の代わりに出す画面でも同じに
  // する。ページが受け取ると、見えていない区画の履歴が戻り、ロックのあいだ残しておく下書きも捨てられる。
  // ほかの所でページを移る「戻る」は、指に合わせてページを縮める（backGestureMotion.ts）。
  const onTopOfHome = location.pathname === "/" && location.search === "";
  const backLeavesApp = state !== "ready" || onTopOfHome;
  useBackOwnership(backLeavesApp);
  const backMovesPage = useCallback(() => !backLeavesApp && !somethingForBackToClose(), [backLeavesApp]);
  useBackGestureMotion(backMovesPage);

  // Android's Back once nothing is left to close: Home from the top of a section, one step back inside one
  // (androidBackStep). Leaving the app and going back in the page's history are left to the app (MainActivity).
  // A Back that comes while the page is still changing goes on from the new page, not from the one still drawn.
  function goBackOnAndroid(event: Event) {
    if (state !== "ready") return;
    const step = androidBackStep(currentLocation(), hasEntryBefore());
    if (step.kind !== "section") return;
    event.preventDefault();
    navigateLocation(sectionPath(step.section), { replace: true });
  }

  // Two themes of the same scheme have different bars, so this follows the theme, not only its scheme.
  useEffect(() => {
    setAndroidAppearance(scheme);
  }, [resolvedTheme, scheme]);

  const runTargetApis = useRunTargetApis(runTargets.selected, runTargets.vaultUnlock.revision);
  const sessionAddresses = useMemo(
    () => addressesByAlias(declared.hosts),
    [declared.hosts],
  );
  const terminalSessions = useTerminalSessions(runTargetApis.sessions, t, state === "ready");
  useForgetClosedComposerDrafts(runTargets.selected, terminalSessions);
  // サイドバーは、PC では隠していなければ、スマホではドロワーを開くか立てたタブレットで固定していれば見えている。
  // 設定を開いているあいだの PC のサイドバーは、セッションの一覧ではなく設定の一覧を出している。
  const navigationHidden = !mobileLayout && desktopNavigation === "hidden";
  const settingsInSidebar = section === "Settings" && !mobileLayout && !navigationHidden;
  const locationBeforeSettings = useLocationBeforeSettings(location, section);
  useSessionProblemToast(terminalSessions.problem, {
    sidebarShown: mobileLayout ? navigationPinned || navigationOpen : !navigationHidden && !settingsInSidebar,
  });
  const runTargetLink = useRunTargetLink({
    selected: runTargets.selected,
    api: runTargets.api,
    enabled: state === "ready" && runTargets.engines.length > 0,
    loaded: terminalSessions.loaded,
    refusal: terminalSessions.remoteRefusal,
  });
  // リモートセッションの操作は、このマシンの Vault と接続先の Vault の両方に知らせる。どちらがロックされても、
  // その画面は使えなくなる。つながっていない接続先には送らない。取り次ぎは接続が無ければ SSH でつなごうとするので、
  // 届かない接続先へ、操作のたびに接続を試みることになる。
  const { runTarget, secrets: runTargetVault } = engineApis;
  const runTargetConnected = runTarget !== null && runTargetLink.connectedEngines.has(runTarget);
  useUserOperationReport({ enabled: state === "ready", vaults: runTargetConnected ? [vaultApi, runTargetVault] : [vaultApi] });
  const terminalWorkspaces = useTerminalWorkspaces({
    sessions: terminalSessions.sessions,
    translate: t,
    enabled: state === "ready",
    onSessionsMoved: terminalSessions.refresh,
    api: runTargetApis.workspaces,
  });
  const deletionUndo = useDeletionUndo(runTargets.selected, declared.readAgain);
  // The terminals draw with the preset this machine uses and the global settings.
  const terminalSettings = useTerminalSettings();
  const [sessionDetails, setSessionDetails] = useStoredValue(sessionDetailsShown);
  const [sessionDetailsSlot, setSessionDetailsSlot] = useState<HTMLDivElement | null>(null);
  const sessionDetailsFit = useMediaQuery(sessionDetailsFitQuery);
  const sessionDetailsColumn: SessionDetailsColumn | null = mobileLayout || !sessionDetailsFit ? null : {
    open: sessionDetails === "shown",
    toggle: () => setSessionDetails(sessionDetails === "shown" ? "hidden" : "shown"),
    slot: sessionDetailsSlot,
  };
  const mainRef = useRef<HTMLElement>(null);
  const openingSize = useOpeningSize({ mainRef, settings: terminalSettings, hostAppearance: declared.hostAppearance, phone: mobileLayout, detailsOpen: sessionDetailsColumn?.open === true });
  const terminalWorkspace = useTerminalWorkspaceController({
    runTarget: runTargets.selected,
    terminalSessions,
    workspaces: terminalWorkspaces.workspaces,
    section,
    navigate,
    closeNavigation,
    vaultRevision: runTargets.vaultUnlock.revision,
    openingSize,
  });
  const {
    splitView,
    closedSessionUndo,
    activeSessionId,
    terminalScreenMounted,
    showSession,
    openLocalShell,
    openSSHSession,
    openSSHSessions,
    duplicateSession,
    openSessionInSplit,
  } = terminalWorkspace;
  const showHomeInPlace = useCallback(() => navigateLocation(sectionPath("Home"), { replace: true }), [navigateLocation]);
  useHomeWithoutSessions({ terminalFace, hasSessionToShow: terminalWorkspace.hasSessionToShow, terminalSessions, showHome: showHomeInPlace });
  const directDestination = useDirectDestinationActions({
    config: gatedApis.config,
    aliases: declared.knownAliases,
    canSave: true,
    open: openSSHSession,
    onSaved: declared.readAgain,
  });
  // A navigation kept open at the left is not a layer: turning a phone into that shape closes the drawer it had
  // open, so no backdrop or focus trap is left over it.
  useEffect(() => {
    if (navigationPinned) setNavigationOpen(false);
  }, [navigationPinned, setNavigationOpen]);
  const navigationBackdropRef = useRef<HTMLDivElement>(null);
  useNavigationSwipe({ enabled: mobileLayout && !navigationPinned && state === "ready", open: navigationOpen, panelRef: navigationPanelRef, backdropRef: navigationBackdropRef, onOpenChange: setNavigationOpen });

  // A page's heading shows the inspector's toggle among its actions on a wide screen, and puts its actions
  // in the top bar on a phone, where its name is hidden (see pageChrome).
  const [phoneActionsSlot, setPhoneActionsSlot] = useState<HTMLDivElement | null>(null);
  const [phoneBackSlot, setPhoneBackSlot] = useState<HTMLDivElement | null>(null);
  const [settingsPagesSlot, setSettingsPagesSlot] = useState<HTMLDivElement | null>(null);
  const pageChrome = useMemo<PageChrome>(() => ({
    inspectorToggle: inspector === null || mobileLayout ? null : (
      <span className="shrink-0 [&>button]:h-8">
        <InspectorToggle
          label={inspector.label}
          open={inspectorOpen}
          attention={inspector.attention}
          buttonRef={inspectorTriggerRef}
          onToggle={() => setInspectorOpen((open) => !open)}
        />
      </span>
    ),
    phoneActionsSlot: mobileLayout ? phoneActionsSlot : null,
    phoneBackSlot: mobileLayout ? phoneBackSlot : null,
    settingsPagesSlot: settingsInSidebar ? settingsPagesSlot : null,
  }), [inspector, inspectorOpen, inspectorTriggerRef, mobileLayout, phoneActionsSlot, phoneBackSlot, setInspectorOpen, settingsInSidebar, settingsPagesSlot]);

  const [sessionShortcut, setSessionShortcut] = useState<SessionShortcutRequest | null>(null);
  const requestSession = useCallback((request: SessionShortcut) => {
    setSessionShortcut((previous) => ({ ...request, serial: (previous?.serial ?? 0) + 1 }));
  }, []);
  const panes = useMemo(() => paneSessionIds(splitView.state.root), [splitView.state.root]);
  // A PC hides its navigation on the shortcut, keeping a narrow column with the button that shows it again; a
  // phone opens or closes its drawer, and a tablet held upright keeps its navigation open.
  const toggleNavigation = useCallback(() => {
    if (!mobileLayout) setDesktopNavigation(desktopNavigation === "hidden" ? "shown" : "hidden");
    else if (!navigationPinned) setNavigationOpen((open) => !open);
  }, [mobileLayout, navigationPinned, desktopNavigation, setDesktopNavigation, setNavigationOpen]);
  // SFTP works with the engine the terminals run on, so a terminal opened from a folder opens on that engine.
  const openSFTPTerminal = useCallback(async (alias: string, cwd?: string) => {
    if (alias === localHostAlias) {
      await openLocalShell(undefined, cwd);
      return;
    }
    await openSSHSession(alias, cwd);
  }, [openLocalShell, openSSHSession]);

  // Splitting beside the session shown: a phone shows one pane at a time, and has no splitting to ask for.
  // 右と下は、それぞれの側にペインを足す広さがあるかが違うので、別々に決める。
  const splitTargetId = splitView.compact ? null : activeSessionId;
  const canSplitRight = splitTargetId !== null && splitView.splitRefusal(splitTargetId, "right") === null;
  const canSplitBelow = splitTargetId !== null && splitView.splitRefusal(splitTargetId, "bottom") === null;
  const { requestSplit } = splitView;
  const splitBesideActive = useMemo((): Partial<Record<PaneEdge, () => void>> => {
    if (splitTargetId === null) return {};
    const ask = (edge: PaneEdge) => () => requestSplit({ targetSessionId: splitTargetId, edge });
    return { ...(canSplitRight ? { right: ask("right") } : {}), ...(canSplitBelow ? { bottom: ask("bottom") } : {}) };
  }, [requestSplit, splitTargetId, canSplitRight, canSplitBelow]);

  // ターミナルの領域を見せて、打てるようにする。リモートセッションを切り替えたときの接続の経過は、そこに出る。選んで
  // いるリモートセッションをほかの画面からもう一度選んだときは、出ているセッションが替わらないので、見せた回数
  // （terminalShowings）でフォーカスを求める。
  const [terminalShowings, setTerminalShowings] = useState(0);
  const showTerminalArea = useCallback(() => {
    closeNavigation();
    navigate("Terminal");
    setTerminalShowings((count) => count + 1);
  }, [closeNavigation, navigate]);
  // 選んでいる sshc エンジンの Vault の画面を開く。リモートセッションの Vault が無いときは、そこで作る。
  const openVault = useCallback(() => {
    closeNavigation();
    navigate("Passwords");
  }, [closeNavigation, navigate]);
  // openOnThisMachine は、このマシンの画面を開く。リモートセッションを選んでいる間、画面はリモートの sshc エンジンの
  // ものなので、localhost に戻してから開く。保存していない下書きを残すと決めて戻れなかったときは、開かない（リモートの
  // 同じ名前の接続先などを開いてしまわないため）。
  const openOnThisMachine = useCallback((open: () => void) => {
    const closeNavigationAndOpen = () => {
      closeNavigation();
      open();
    };
    if (runTargets.selected === null) closeNavigationAndOpen();
    else runTargets.select(null, closeNavigationAndOpen);
  }, [runTargets, closeNavigation]);
  const openThisMachineUpdate = useCallback(() => openOnThisMachine(() => navigate("About")), [openOnThisMachine, navigate]);
  const runTargetList = useMemo(() => runTargetChoices(runTargets.engines), [runTargets.engines]);
  // リモートセッションの一覧から、その接続先（このマシンの Connections）の色などの設定を開く。
  const openThisMachineConnectionSettings = useCallback((identity: HostIdentity) => {
    const settingsLocation = connectionLocation({ path: identity.path, alias: identity.alias, panel: "Sshc", advanced: "Settings" });
    openOnThisMachine(() => navigateLocation(settingsLocation));
  }, [openOnThisMachine, navigateLocation]);
  // openSnippet は、Snippets の画面でスニペットを開く。コマンドパレットと、ターミナルのクイックコマンドが使う。
  const openSnippet = useCallback(
    (id: string) => navigateLocation(snippetLocation({ kind: "saved", id })),
    [navigateLocation],
  );
  // 設定の項目を開く求め。コマンドパレットの結果と、項目を指す URL（/settings/terminal?setting=font-size）から作る。
  const settingsItems = useSettingsItemRequest({ location, navigateLocation });
  const chooseRunTargetHere = useCallback(
    (alias: string | null) => chooseRunTarget({ targets: runTargets, link: runTargetLink, showTerminal: showTerminalArea }, alias),
    [runTargets, runTargetLink, showTerminalArea],
  );

  // 状態ごとの並びの行と、セッションの履歴の戻る・進むで、ほかのリモートセッションのセッションを開くときは、
  // そのエンジンを選んでから開く。接続の経過は、ターミナルの領域に出る。
  const selectRunTargetForSession = useCallback((alias: string | null, whenSelected: () => void) => {
    return runTargets.select(alias, () => {
      if (alias !== null) showTerminalArea();
      whenSelected();
    });
  }, [runTargets, showTerminalArea]);
  const sessionJump = useShowSessionOnRunTarget({
    runTarget: runTargets.selected, sessions: terminalSessions.sessions, sessionsLoaded: terminalSessions.loaded,
    sessionsRefused: terminalSessions.remoteRefusal !== null, showSession, selectRunTarget: selectRunTargetForSession,
  });
  // スマホで、アプリのヘッダーと下のタブの代わりにターミナルの上のバーを出すのは、セッションを使えるあいだだけにする。
  // セッションが無いときと、実行先の断りがターミナルの画面を隠すときは、ヘッダーを残して移動できるようにする。
  // 実行先を替えて一覧を待つあいだは、選んだセッションがまだ無いので、前に開いていたターミナルが出ているかを見る。
  const keptTerminals = useRef<KeptTerminals>(new Map()).current;
  // ロックやサインアウトで TerminalScreen が外れたら、残したターミナルも忘れる。残すと、解除したときに、選んでいない
  // 実行先のターミナルまで作り直し、ロックする前の一覧にあったセッションへつなぎに行く。
  if (state !== "ready") keptTerminals.clear();
  const jumpingTo = sessionJump.jumping?.sessionId ?? null;
  const keptChoice = { kept: keptTerminals.get(runTargets.selected), jumpingTo };
  const refusalOver = refusalOverTerminals(terminalSessions, { activeSessionId, kept: keptChoice.kept });
  const sessionShown = terminalSessions.loaded ? activeSessionId !== null : keptTerminalUsable(keptChoice);
  const terminalInUse = refusalOver === null ? sessionShown : refusalOver.screenKept;
  // リモートセッションでセッションを開くのを待つパネル（RunTargetConnectingPanel）は、上のバーも覆う。出ているあいだは、
  // ほかの画面へ移れるようにヘッダーと下のタブを出す。
  const openingPanelShown = useDelayedFlag(runTargets.selected !== null && terminalSessions.opening, waitNoticeDelayMs);
  const terminalTopBar = mobileLayout && terminalFace && terminalInUse && !openingPanelShown;
  const mobileNavigationShown = state === "ready" && mobileLayout && !terminalTopBar;
  // What sits above the floating bottom bar outside the app's own tree (the toast region) reads its height
  // from the root element too (--mobile-navigation-inset in index.css).
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.mobileNavigation = String(mobileNavigationShown);
    root.dataset.mobileNavigationPlacement = navigationRail ? "rail" : "bottom";
    return () => {
      delete root.dataset.mobileNavigation;
      delete root.dataset.mobileNavigationPlacement;
    };
  }, [mobileNavigationShown, navigationRail]);
  const isClosedSession = useClosedSessionCheck({
    engines: runTargets.listed ? runTargets.engines : null, runTarget: runTargets.selected, sessions: terminalSessions.sessions,
    listed: terminalSessions.loaded && terminalSessions.remoteRefusal === null, others: runTargets.others,
  });
  const sessionHistory = useSessionHistory({
    current: { runTarget: runTargets.selected, sessionId: activeSessionId },
    recording: terminalFace && terminalSessions.loaded,
    jumping: sessionJump.jumping !== null, isGone: isClosedSession, show: sessionJump.show,
  });

  useTransferQueuePolling(runTargets.selected, state === "ready");
  useTransferUnloadWarning(runTargets.selected);

  const openNotifiedSession = useOpenNotifiedSession({
    runTarget: runTargets.selected, sessions: terminalSessions.sessions, sessionsLoaded: terminalSessions.loaded,
    engines: runTargets.engines, show: sessionJump.show,
  });
  useOpenTappedNotification({ ready: state === "ready" && runTargets.listed, openNotifiedSession });
  const unreadSessions = useTerminalNotifications(terminalSessions.sessions, {
    listReceived: terminalSessions.listReceived,
    activeSessionId: terminalFace ? activeSessionId : null,
    runTarget: runTargets.selected,
    others: runTargets.others,
    t,
    openNotifiedSession,
  });
  useProgramWaitSeenReport({ runTarget: runTargets.selected, sessions: terminalSessions.sessions, activeSessionId: terminalFace ? activeSessionId : null });
  const seenByRunTarget = useSeenProgramStatus({
    sessions: terminalSessions.sessions, sessionsLoaded: terminalSessions.loaded, activeSessionId: terminalFace ? activeSessionId : null, runTarget: runTargets.selected,
  });
  const seenProgramStatus = seenOn(seenByRunTarget, runTargets.selected);
  const activitySources = useActivitySources({
    runTarget: runTargets.selected, sessions: terminalSessions.sessions, workspaces: terminalWorkspaces.workspaces,
    unread: unreadSessions, seenByRunTarget, others: runTargets.others,
  });
  const numbersOfSessions = useMemo(() => sessionNumbers(activitySources), [activitySources]);
  // 替えたばかりのエンジンの、読み終えるまでの空の一覧は、セッションが閉じたことを表さない。
  const readActivitySources = useMemo(
    () => activitySources.filter((source) => source.runTarget !== runTargets.selected || terminalSessions.loaded),
    [activitySources, runTargets.selected, terminalSessions.loaded],
  );
  // Android のアプリは、プログラムの待ちを、画面を通さずに通知する。
  useBlockedProgramNotifications(readActivitySources, { enabled: !notificationsComeFromAndroid(), t, openNotifiedSession });
  const sidebarSessions = useSidebarSessionOrder(activitySources);
  const currentSession = useMemo(
    () => sessionJump.jumping ?? (activeSessionId === null ? null : { runTarget: runTargets.selected, sessionId: activeSessionId }),
    [activeSessionId, runTargets.selected, sessionJump.jumping],
  );
  const showNextWaitingSession = useShowNextWaitingSession({ sources: activitySources, current: terminalFace ? currentSession : null, show: sessionJump.show });
  const appActionContext: AppActionContext = {
    terminalFace,
    sidebarSessions,
    currentSession,
    activeSessionId,
    panes,
    splitBesideActive,
    navigate,
    showSession,
    showSessionOnRunTarget: sessionJump.show,
    openPalette,
    requestSession,
    toggleNavigation,
    runTargets: runTargetList,
    selectedRunTarget: runTargets.selected,
    chooseRunTarget: chooseRunTargetHere,
    sessionHistory,
    showNextWaitingSession,
    ...(closedSessionUndo.canUndo ? { undoCloseSession: () => void closedSessionUndo.undoClose() } : {}),
  };
  useAppShortcuts({ enabled: state === "ready", shortcuts, ...appActionContext });
  const sessionsNeedAttention = useActivityNeedsAttention(activitySources);
  const overviewEntries = useSelectedRunTargetActivity(activitySources);

  function addConnection() {
    handoffs.setConnectionDraft(null);
    navigateLocation(connectionFormLocation({ kind: "newConnection" }));
  }

  const changeOSC52 = useOSC52Setting();
  const paletteCommands = usePaletteCommands({
    passwordless: session.passwordless,
    bindings: shortcuts,
    actionContext: appActionContext,
    removeActiveFromSplit: activeSessionId !== null && splitView.groupBySession.has(activeSessionId) ? () => splitView.removeFromSplit(activeSessionId) : null,
    osc52Enabled: terminalSettings.osc52 ?? false,
    onOSC52Change: changeOSC52,
    navigate,
    addConnection,
    openSettingsItem: settingsItems.openSettingsItem,
    openSettingsPage: (page) => { navigateLocation(settingsPagePath(page)); },
    openLocalShell: () => void openLocalShell(),
    editSnippet: openSnippet,
    onLocked: session.lock,
    onStillUnlocked: session.openVault,
  });

  function followSectionLink(
    event: MouseEvent<HTMLAnchorElement>,
    target: Section,
  ) {
    if (!opensInThisPage(event)) return;
    event.preventDefault();
    navigate(target);
  }

  function navigateFromMenu(event: MouseEvent<HTMLAnchorElement>, target: Section) {
    setNavigationOpen(false);
    followSectionLink(event, target);
  }

  // While the vault is rechecked on coming back to the page, the app is inert; the focus goes back to the terminal
  // (or whatever had it) afterwards, but not to a text field on a phone, where it would raise the keyboard.
  const heldForRecheck = state === "ready" && vaultRecheck !== "idle";
  const rechecked = useRef<HTMLDivElement>(null);
  useFocusBackAfterInert(rechecked, heldForRecheck, { keyboardOnScreen: mobileLayout, reopenKeyboard: screenPreset.interface?.reopenKeyboardOnReturn === true });

  if (state === "locked") {
    // ここでロックを解除するのは、リモートセッションを選んでいても、クライアントの Vault である。
    return (
      <ShownMachineWording runTarget={null}>
        <LockScreen
          exists={vaultExists}
          passwordless={session.passwordless}
          minPassphraseLength={session.minPassphraseLength}
          version={version}
          offerSignOut={!runsInAndroidApp()}
          discardedInput={session.discardedByLock}
          onExists={session.markVaultExists}
          onOpen={session.openVault}
        />
      </ShownMachineWording>
    );
  }

  if (state === "error") {
    return (
      <ShownMachineWording runTarget={null}>
        <BootstrapErrorScreen
          failure={failure}
          requestFailure={requestFailure}
          version={version}
          onCloseFailure={session.clearRequestFailure}
        />
      </ShownMachineWording>
    );
  }

  if (state === "session-ended") {
    return (
      <ShownMachineWording runTarget={null}>
        <SessionEndedScreen keptRegistration={session.keptRegistration} />
      </ShownMachineWording>
    );
  }

  const app = (
    <EngineApisProvider apis={gatedApis}>
    <div className={`sshc-app flex h-screen flex-col bg-canvas text-ink ${remoteIndicator === "none" ? "" : remoteSessionTagRoom}`} data-mobile={mobileLayout} data-navigation-pinned={mobileLayout && navigationPinned} data-navigation-hidden={navigationHidden}>
      {runTargets.selected === null || remoteIndicator === "none" ? null : <RemoteSessionFrame alias={runTargetName(runTargets.selected)} color={remoteFrameColor} indicator={remoteIndicator} connecting={runTargetLink.phase === "connecting" || runTargetLink.phase === "awaitingEngine"} />}
      <div
        ref={rechecked}
        className="contents"
        inert={heldForRecheck}
        aria-hidden={heldForRecheck ? true : undefined}
      >
        {/* On a phone the terminal draws its own top bar (its menu button opens this navigation), as in the design. */}
        {terminalTopBar ? null : <AppHeader
          route={route}
          navigationOpen={navigationOpen}
          navigationId={navigationId}
          navigationToggleRef={navigationTriggerRef}
          navigationPinned={navigationPinned}
          onToggleNavigation={() => setNavigationOpen((open) => !open)}
          inspector={inspector}
          inspectorOpen={inspectorOpen}
          {...(mobileLayout ? { inspectorToggleRef: inspectorTriggerRef } : {})}
          onToggleInspector={() => setInspectorOpen((open) => !open)}
          actionsSlotRef={setPhoneActionsSlot}
          backSlotRef={setPhoneBackSlot}
          sectionLabels={sectionLabels}
        />}
        {requestFailure === null ? null : (
          <ErrorDiagnosticNotice
            diagnostic={requestFailure}
            version={version}
            onClose={session.clearRequestFailure}
          />
        )}
        <div
          style={
            {
              "--navigation-width": navigationHidden ? hiddenNavigationWidth : `${desktopNavigationWidth}px`,
              "--shown-navigation-width": `${desktopNavigationWidth}px`,
              "--hidden-navigation-width": hiddenNavigationWidth,
            } as CSSProperties
          }
          data-session-details={sessionDetails}
          // 列の幅は shell/navigation.css が決める。
          className={`sshc-app-layout grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] ${
            inspector !== null && inspectorOpen ? "lg:[--inspector-column:17rem]" : ""
          }`}
        >
          {/* The backdrop stays in the page while the navigation is closed, unseen and not in the way, so that a finger
              pulling the navigation out darkens it as far as the panel is out (useNavigationSwipe). It fades with the
              panel's own slide when a button opens or closes the navigation. */}
          {navigationPinned ? null : (
            <div
              ref={navigationBackdropRef}
              aria-hidden="true"
              data-navigation-backdrop
              onClick={() => setNavigationOpen(false)}
              className={`sshc-navigation-backdrop fixed inset-0 z-20 bg-canvas/70 md:hidden ${navigationOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
            />
          )}
          {navigationHidden ? (
            // The column the hidden navigation leaves (hiddenNavigationWidth): only the button that shows it again.
            <div data-show-navigation className="flex justify-center pt-3">
              <IconButton label={sessionsNeedAttention ? t("shell.navigationShowAttention") : t("shell.navigationShow")} size="panel"
                className="relative" onClick={toggleNavigation}>
                <Icon name="navigationShow" className="size-4" />
                {/* 待っているか失敗したセッションがあれば、隠したサイドバーを開くボタンに点を出す（PC だけ）。 */}
                {sessionsNeedAttention ? (
                  <span aria-hidden="true" data-navigation-attention
                    className="sshc-attention-dot absolute right-1 top-1 size-1.5 rounded-full bg-notice-ink shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-notice-ink)_22%,transparent)]" />
                ) : null}
              </IconButton>
            </div>
          ) : null}
          <AppNavigation
            navigationRef={navigationPanelRef}
            navigationId={navigationId}
            version={version}
            state={state}
            navigationOpen={navigationOpen || navigationPinned}
            mobileLayout={mobileLayout}
            hidden={navigationHidden}
            settingsSidebar={settingsInSidebar ? (
              <SettingsSidebar sessionsNeedAttention={sessionsNeedAttention} onBack={() => navigateLocation(locationBeforeSettings())} pagesSlotRef={setSettingsPagesSlot} />
            ) : null}
            desktopWidth={desktopNavigationWidth}
            onDesktopWidthChange={resizeDesktopNavigation}
            startSections={startSections}
            section={section}
            sectionIcons={sectionIcons}
            sectionLabels={sectionLabels}
            onNavigate={navigateFromMenu}
            terminalSessions={terminalSessions}
            terminalWorkspaces={terminalWorkspaces}
            runTargets={runTargets}
            runTargetLink={runTargetLink}
            activeSessionId={activeSessionId}
            unreadBySession={unreadSessions}
            seenProgramStatus={seenProgramStatus}
            onShowSession={showSession}
            splitView={splitView}
            onShowSplitGroup={(number) => {
              splitView.dispatch({ type: "select-group", number });
              closeNavigation();
              navigate("Terminal");
            }}
            onShowTerminal={showTerminalArea}
            canSplitSession={(id, edge) => id === activeSessionId ? splitBesideActive[edge] !== undefined : splitView.canSplit(id, activeSessionId, edge)}
            splitLacksRoom={(id, edge) => activeSessionId !== null
              && (id === activeSessionId ? splitView.splitRefusal(id, edge) === "room" : splitView.lacksRoomFor(id, activeSessionId, edge))}
            onSplitSession={(id, edge) => {
              if (activeSessionId === null) return;
              // The session shown cannot go beside itself: this asks what goes beside it, as the terminal's 「…」 does.
              if (id === activeSessionId) {
                splitBesideActive[edge]?.();
                return;
              }
              splitView.split({ sourceSessionId: id, targetSessionId: activeSessionId, edge });
              closeNavigation();
              navigate("Terminal");
            }}
            onDuplicateSession={(id) => void duplicateSession(id)}
            onOpenShell={(workspaceId) => void openLocalShell(undefined, undefined, workspaceId)}
            aliases={declared.knownAliases}
            hosts={declared.hosts}
            engineChoices={{ aliases: thisMachineDeclared.knownAliases, hosts: thisMachineDeclared.hosts }}
            onOpenConnectionSettings={openThisMachineConnectionSettings}
            onConnect={(alias, workspaceId) => void openSSHSession(alias, undefined, workspaceId)}
            directDestination={directDestination}
            onOpenCommandPalette={openPaletteFromNavigation}
            sessionShortcut={sessionShortcut}
            activitySources={activitySources}
            onShowSessionOnRunTarget={sessionJump.show}
            revealSession={sessionHistory.arrival}
          />

          <main ref={mainRef} className="relative flex min-h-0 min-w-0 flex-col overflow-hidden">
            <SectionNotices
              section={section}
              vaultMigration={vaultMigration}
              onDismissVaultMigration={session.clearVaultMigration}
              connectionDraft={handoffs.connectionDraft}
              onReturnToConnectionDraft={() => navigate("Connections")}
            />
            {state === "ready" && settingsLoaded && runTargets.listed ? (
              <div className="relative min-h-0 flex-1 overflow-hidden">
                {terminalScreenMounted ? (
                  <div className={terminalFace ? "h-full" : "hidden"}>
                    <SessionDetailsColumnContext.Provider value={sessionDetailsColumn}>
                    <TerminalScreen
                      visible={terminalFace}
                      splitView={splitView}
                      terminalSessions={terminalSessions}
                      activeSessionId={activeSessionId}
                      settings={terminalSettings}
                      hostAppearance={declared.hostAppearance}
                      hostVPN={declared.hostVPN}
                      hostSettingsRead={declared.read}
                      api={runTargetApis.sessions}
                      runTargets={runTargets}
                      runTargetLink={runTargetLink}
                      onOSC52Change={changeOSC52}
                      onOpenRemotePath={handoffs.openRemotePath}
                      onOpenSnippet={openSnippet}
                      onOpenNavigation={navigationPinned ? undefined : () => setNavigationOpen(true)}
                      onOpenVault={openVault}
                      onOpenThisMachineUpdate={openThisMachineUpdate}
                      overviewEntries={overviewEntries}
                      onShowSession={showSession}
                      jumpingTo={jumpingTo}
                      kept={keptTerminals}
                      showings={terminalShowings}
                    />
                    </SessionDetailsColumnContext.Provider>
                  </div>
                ) : null}
                <PageChromeContext.Provider value={pageChrome}>
                  <KeptSections
                    kept={keptSections.kept}
                    shown={section}
                    viewProps={{
                      navigation: {
                        location,
                        fileTarget: handoffs.fileTarget,
                        onFileTargetHandled: handoffs.consumeFileTarget,
                        onNavigate: navigate,
                        onNavigateLocation: navigateLocation,
                        onNavigateForCreation: (target: CreationPrerequisite) =>
                          navigate(target),
                        onOpenFile: handoffs.openFile,
                        onNavigationBlockerChange: keptSections.setNavigationBlocker,
                        onOpenSearch: openPalette,
                        settingsItemRequest: settingsItems.request,
                      },
                      handoff: {
                        connectionKey: handoffs.connectionKey,
                        publicKey: handoffs.publicKey,
                        connectionDraft: handoffs.connectionDraft,
                        onAssignGeneratedKey: handoffs.assignGeneratedKey,
                        onInstallGeneratedKey: handoffs.installGeneratedKey,
                        onConnectionKeyApplied: handoffs.consumeConnectionKey,
                        onPublicKeyHandled: handoffs.consumePublicKey,
                        onConnectionDraftChange: handoffs.setConnectionDraft,
                      },
                      shell: {
                        onLock: session.lock,
                        onVaultChanged: session.openVault,
                        passwordless: session.passwordless,
                        onInspector: setInspector,
                        onShowInspector: () => setInspectorOpen(true),
                        terminalSessions,
                        runTarget: runTargets.selected,
                        onOpenSSHSession: openSSHSession,
                        onOpenSSHSessions: openSSHSessions,
                        onOverviewRead: declared.adoptOverview,
                        onOpenLocalShell: () => void openLocalShell(),
                        onAddConnection: addConnection,
                        onOpenTerminal: openSFTPTerminal,
                      },
                      declared: { groups: declared.groups, knownAliases: declared.knownAliases, hosts: declared.hosts, read: declared.read, hostVPN: declared.hostVPN, hostLook: declared.hostLook },
                      sftpTarget: handoffs.sftpTarget,
                      onSftpTargetHandled: handoffs.consumeSftpTarget,
                    }}
                  />
                </PageChromeContext.Provider>
                {route.kind === "section" ? null : (
                  <NotFoundSection pathname={route.pathname} onGoHome={(event) => followSectionLink(event, "Home")} />
                )}
              </div>
            ) : <RouteSkeleton />}
          </main>
          {terminalFace && sessionDetailsColumn !== null && activeSessionId !== null ? <SessionDetailsPane open={sessionDetailsColumn.open} slotRef={setSessionDetailsSlot} /> : null}
          {inspector !== null && inspectorOpen ? (
            <InspectorPane label={inspector.label} underTopBar={mobileLayout && !terminalTopBar} onClose={() => setInspectorOpen(false)} paneRef={inspectorPanelRef}>
              {inspector.body}
            </InspectorPane>
          ) : null}
        </div>
        {mobileNavigationShown ? <MobileNavigation section={section} onNavigate={navigateFromMenu} /> : null}
        {state === "ready" ? <TransferNotifications /> : null}
        {/* Asked of the engine in use: a run target asks the first time it is used after
            it restarted, once its Vault is unlocked (it lists its sessions again). An
            engine that restarted between two lists names a new offer, which asks again. */}
        {state === "ready" && terminalSessions.remoteRefusal === null ? (
          <TerminalRestorePrompt
            key={`${runTargets.selected ?? ""}:${terminalSessions.restoreOffer ?? ""}`}
            api={runTargetApis.restore}
            host={runTargets.selected === null ? null : runTargetName(runTargets.selected)}
            onRestored={terminalSessions.refresh}
          />
        ) : null}
        {state === "ready" ? (
          <SplitRequestDialog
            splitView={splitView}
            sessions={terminalSessions.sessions}
            aliases={declared.knownAliases}
            hosts={declared.hosts}
            runTarget={runTargets.selected}
            directDestination={directDestination}
            onOpen={(request, place) => void openSessionInSplit(request, place)}
            onSplit={() => navigate("Terminal")}
          />
        ) : null}
        {state === "ready" ? (
          <CommandPalette
            open={commandPaletteOpen}
            commands={paletteCommands.commands}
            laterCommands={paletteCommands.laterCommands}
            returnFocusRef={commandPaletteReturnFocusRef}
            hosts={declared.hosts}
            files={declared.files}
            sessions={terminalSessions.sessions}
            unreadBySession={unreadSessions}
            sectionLabels={sectionLabels}
            onClose={closePalette}
            onConnect={openSSHSession}
            direct={directDestination}
            onOpenHostSettings={(identity) =>
              navigateLocation(
                connectionLocation({
                  path: identity.path,
                  alias: identity.alias,
                  panel: "Basic",
                  advanced: "Settings",
                }),
              )
            }
            onOpenFile={(path) => handoffs.openFile(path, 1)}
            onNavigate={navigate}
            onOpenSnippet={paletteCommands.openSnippet}
            onOpenSession={showSession}
          />
        ) : null}
      </div>
      {state === "ready" ? (
        <>
          <ClosedSessionToasts notices={closedSessionUndo.notices} onUndo={(id) => void closedSessionUndo.undoNotice(id)} onDismiss={closedSessionUndo.dismissNotice} />
          <DeletionUndoToast notice={deletionUndo.notice} onUndo={(id) => void deletionUndo.undoNotice(id)} onDismiss={deletionUndo.dismissNotice} />
        </>
      ) : null}
      {heldForRecheck && vaultRecheck === "checking" ? <VaultRecheckMark /> : null}
      {heldForRecheck && vaultRecheck === "retrying" ? <VaultRecheckOverlay /> : null}
    </div>
    {routeQuestion}
    </EngineApisProvider>
  );
  return (
    <SessionAddressesContext.Provider value={sessionAddresses}>
      <SessionEngineContext.Provider value={runTargets.selected}>
        <SessionNumbersContext.Provider value={numbersOfSessions}>
          <SessionClosingContext.Provider value={closedSessionUndo.closing}>
            <DeletionUndoContext.Provider value={deletionUndo.offerUndo}>
              <UndoneDeletionsContext.Provider value={deletionUndo.undoneDeletions}>{app}</UndoneDeletionsContext.Provider>
            </DeletionUndoContext.Provider>
          </SessionClosingContext.Provider>
        </SessionNumbersContext.Provider>
      </SessionEngineContext.Provider>
    </SessionAddressesContext.Provider>
  );
}
