import { Suspense, lazy, useEffect, useRef } from "react";
import type { TerminalAppearance, TerminalSettings } from "../api/settings";
import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import { conversationLookOf } from "../conversation/conversationLook";
import { useTranslate } from "../i18n/context";
import { programBackgroundFillOf } from "../terminal/programBackground";
import { terminalIdentityOf } from "../terminal/terminalIdentity";
import { terminalDisplayTitle } from "../terminal/terminalPresentation";
import { resolveAppearance } from "../terminal/appearance";
import { terminalLookOf } from "../terminal/terminalLook";
import { terminalDisplayOf } from "../terminal/terminalDisplay";
import { terminalOperationOf } from "../terminal/terminalOperation";
import { TerminalSplitView } from "../splitView/TerminalSplitView";
import { defaultRetainedTerminals } from "../splitView/retainedSessions";
import type { SplitViewController } from "../splitView/useSplitView";
import type { PaneRendering } from "../splitView/paneControls";
import type { RemotePathAction } from "../sftp/SFTPPanel";
import { hostSettingsToDrawWith, type HostSettings } from "../terminal/hostSettings";
import { useSessionClosing } from "../terminal/sessionClosingContext";
import { SessionEngineContext } from "../terminal/sessionDestination";
import type { TerminalSessionsState } from "../terminal/sessions";
import type { ExitReport } from "../terminal/stream";
import { RouteSkeleton } from "../ui/RouteSkeleton";
import type { PaneEdge } from "../splitView/layout";
import { maximumSplitGroups } from "../splitView/splitGroups";
import { splitRoomRefusalKey } from "../splitView/splitRoomRefusal";
import { RunTargetConnectingPanel } from "../terminal/RunTargetConnectingPanel";
import { RunTargetRefusalPanel } from "../terminal/RunTargetRefusalPanel";
import { refusalOverTerminals } from "../terminal/refusalOverTerminals";
import { useDismissibleDisconnection } from "../terminal/useDismissibleDisconnection";
import type { RunTargetLink } from "../terminal/useRunTargetLink";
import type { RunTargetsState } from "../terminal/useRunTargets";
import { useKeepScreenAwake } from "../terminal/keepScreenAwake";
import { useScreenWakeLock } from "../terminal/useScreenWakeLock";
import { useChangeCount } from "../ui/useChangeCount";
import type { ActivitySession } from "../terminal/sessionActivity";
import { ScreenPreviewStoreContext } from "../terminal/screenPreviewStoreContext";
import { SessionOverview } from "../terminal/SessionOverview";
import { useTerminalScreenOverview } from "../terminal/useTerminalScreenOverview";

const TerminalView = lazy(() =>
  import("../terminal/TerminalView").then(({ TerminalView }) => ({ default: TerminalView })),
);

// ShownTerminals is what a run target's terminals are drawn from: its sessions, how they are split and its API.
type ShownTerminals = {
  runTarget: string | null;
  sessions: TerminalSession[];
  splitView: SplitViewController;
  api: Pick<TerminalSessionsApi, "terminalStreamTicket" | "streamPath" | "terminalSessionDirectory" | "terminalSessionConversation" | "terminalSessionConversationImage" | "attachTerminalSessionConversationImage">;
} & HostSettings;

// Terminals stay mounted behind other sections so output keeps flowing.
// Each session uses its host's appearance.
export function TerminalScreen({
  visible,
  terminalSessions,
  activeSessionId,
  splitView,
  settings,
  hostAppearance,
  hostVPN,
  hostSettingsRead,
  api,
  runTargets,
  runTargetLink,
  onOpenRemotePath,
  onOpenSnippet,
  onOSC52Change,
  onOpenNavigation,
  onOpenVault,
  onOpenThisMachineUpdate,
  overviewEntries,
  onShowSession,
  jumping,
  showings,
}: {
  // showings は、リモートセッションを選んで、ターミナルの領域を見せた回数。増えると、出ているセッションに
  // フォーカスする。
  showings: number;
  // jumping は、ほかの実行先のセッションを選んで、その実行先の一覧を待っている途中かどうか（useShowSessionOnRunTarget）。
  jumping: boolean;
  // overviewEntries は、スマホのセッションの全体表示に並べるセッション（今のエンジンの、サイドバーに出ているもの）。
  overviewEntries: readonly ActivitySession[];
  // onShowSession は、全体表示で選んだセッションをターミナルに出す。
  onShowSession: (sessionId: string) => void;
  // onOpenVault は、選んでいる sshc エンジンの Vault の画面を開く（Vault が無いときに作る）。
  onOpenVault: () => void;
  // onOpenThisMachineUpdate は、このマシンに戻して、このマシンの sshc の更新の画面を開く。
  onOpenThisMachineUpdate: () => void;
  // onOpenNavigation opens the sidebar from a phone's terminal top bar; undefined while the sidebar stays open.
  onOpenNavigation?: (() => void) | undefined;
  visible: boolean;
  terminalSessions: TerminalSessionsState;
  activeSessionId: string | null;
  splitView: SplitViewController;
  settings: TerminalSettings;
  hostAppearance: Map<string, TerminalAppearance>;
  // hostVPN は、alias ごとに通るVPNルートの名前である。
  hostVPN: Map<string, string>;
  // hostSettingsRead は、hostAppearance と hostVPN が、今の実行先の SSH の設定から読んだものかどうか。
  // 実行先を替えた直後は、読み終えるまで空である。
  hostSettingsRead: boolean;
  // api is the terminal API of the run target the sessions belong to.
  api: Pick<TerminalSessionsApi, "terminalStreamTicket" | "streamPath" | "terminalSessionDirectory" | "terminalSessionConversation" | "terminalSessionConversationImage" | "attachTerminalSessionConversationImage">;
  // runTargets says which engine that is; its selected alias is null for this
  // machine.
  runTargets: RunTargetsState;
  runTargetLink: RunTargetLink;
  onOpenRemotePath: (
    alias: string,
    path: string,
    action: RemotePathAction,
  ) => void;
  // onOpenSnippet は、ターミナルのクイックコマンドで選んだスニペットを Snippets の画面で開く。
  onOpenSnippet: (id: string) => void;
  // onOSC52Change turns OSC 52 on or off for every terminal.
  onOSC52Change: (enabled: boolean) => Promise<void>;
}) {
  const runTarget = runTargets.selected;
  // 一覧を断るのは SSH の接続先のエンジンだけで、このマシンの一覧の失敗はここには出さない。
  const refusalOver = runTarget === null ? null : refusalOverTerminals(terminalSessions, activeSessionId);
  // refusal は、ターミナルの画面を隠して出す断りである。画面を残す断り（disconnection）は、その上のモーダルで出す。
  const refusal = refusalOver === null || refusalOver.screenKept ? null : refusalOver.refusal;
  const disconnection = useDismissibleDisconnection(runTarget, refusalOver !== null && refusalOver.screenKept ? refusalOver.refusal : null);
  const shownRefusal = refusal ?? disconnection.shown;
  // Opening a session on this machine shows nothing here: it takes no connection, and a failure stays on the screen it
  // was asked from. Reading its sessions is waited for like a run target's.
  const waitingForEngine = refusal === null && (!terminalSessions.loaded || (runTarget !== null && terminalSessions.opening));
  // listed は、今の実行先の一覧を読み終え、そのターミナルを画面に出せるかである。
  const listed = terminalSessions.loaded && refusal === null;
  // The terminals of a run target stay mounted while another is shown, so that coming back finds their scrollback,
  // the size the text was zoomed to and what was being typed. A run target's own list is read again when it is shown;
  // until it answers, and while it is behind another, its terminals are drawn from what it listed last.
  const kept = useRef(new Map<string | null, ShownTerminals>()).current;
  if (listed) {
    // A terminal draws with the appearance its connection asks for. Those settings are read after the engine is
    // chosen, and are another engine's while it is behind: until this engine's are read, its terminals keep the ones
    // they were drawn with. A terminal given another font changes its size, and the program in it is told.
    const hostSettings = hostSettingsToDrawWith({ current: { hostAppearance, hostVPN }, read: hostSettingsRead, drawnWith: kept.get(runTarget) });
    kept.set(runTarget, { runTarget, sessions: terminalSessions.sessions, splitView, api, ...hostSettings });
  }
  for (const keptRunTarget of kept.keys()) {
    if (keptRunTarget !== null && keptRunTarget !== runTarget && !runTargets.engines.includes(keptRunTarget)) kept.delete(keptRunTarget);
  }
  // usable は、今の実行先のターミナルに打てるかである。戻ってきた実行先のターミナルは、バックグラウンドで保持して
  // いて入出力がつながったままなので、一覧が届くのを待たずに打てる。待つと、そのあいだに打った文字がどこにも届かない。
  // セッションを選んで開いている途中（jumping）は、前に開いていたターミナルが先に出るので、選んだものが出るまで
  // 打たせない。
  const usable = listed || (refusal === null && !jumping && kept.has(runTarget));
  // onScreenChanges は、画面に出ていて打てる実行先が替わった回数である。替わると、出したセッションにフォーカスする
  // （focusRequest）。戻ってきた実行先のターミナルは描き直さないので、分割の focusRevision だけでは、選んだときの
  // フォーカスが入らない。ほかの画面を見ているあいだに替わったときは、ターミナルが見えたときに数える。
  const usableOnScreen = useRef<string | null | undefined>(undefined);
  if (visible) usableOnScreen.current = usable ? runTarget : undefined;
  const onScreenChanges = useChangeCount(usableOnScreen.current);
  const t = useTranslate();
  const sessionClosing = useSessionClosing();
  const session = terminalSessions.sessions.find((session) => session.id === activeSessionId) ?? null;
  const keepScreenAwake = useKeepScreenAwake();
  // Only while a terminal is on the screen: other sections let the screen turn off as usual.
  useScreenWakeLock(keepScreenAwake && visible && session !== null);
  useEffect(() => {
    document.title = session === null ? "sshc" : `${terminalDisplayTitle(session)} · sshc`;
    return () => { document.title = "sshc"; };
  }, [session]);
  // splitRefusalText は、ターミナルの［…］で、セッションの edge の側に分割できない理由（押せない項目に出す）。
  // 分割できるときは undefined。
  function splitRefusalText(view: SplitViewController, sessionId: string, edge: PaneEdge): string | undefined {
    switch (view.splitRefusal(sessionId, edge)) {
      case "ended": return t("splitView.refusedEnded");
      case "groups": return t("splitView.maxGroups", { count: maximumSplitGroups });
      case "sessions": return t("terminal.limitReached", { max: terminalSessions.maxSessions });
      case "room": return t(splitRoomRefusalKey(edge));
      case null: return undefined;
    }
  }
  // terminalRenderer draws the terminals of one run target: the one shown, or one kept behind it (shownTerminals).
  // A kept terminal is not on the screen whatever the section, and what its stream says about its session is left for
  // the list to say when its run target is shown again: the list this screen holds is another engine's.
  const terminalRenderer = (shown: ShownTerminals, onScreen: boolean) => function renderTerminal(session: TerminalSession, { splitPane, headerDrag, inPane }: PaneRendering) {
    // 一覧を読み直しているあいだ、アプリの activeSessionId は空なので、描いている分割表示の選択を使う。
    const active = onScreen && visible && shown.splitView.state.activeSessionId === session.id;
    const appearance = resolveAppearance(
      session.alias === undefined
        ? undefined
        : shown.hostAppearance.get(session.alias),
      settings.appearance,
    );
    const vpnProfile = session.alias === undefined ? "" : shown.hostVPN.get(session.alias) ?? "";
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<RouteSkeleton kind="terminal" />}>
        <TerminalView
          key={session.id}
          session={session}
          active={active}
          inPane={inPane}
          focusRequest={shown.splitView.state.focusRevision + onScreenChanges + showings}
          splitPane={splitPane}
          headerDrag={headerDrag}
          {...(shown.splitView.compact ? {} : { onSplit: (edge: PaneEdge) => shown.splitView.requestSplit({ targetSessionId: session.id, edge }) })}
          splitRefusal={(edge: PaneEdge) => splitRefusalText(shown.splitView, session.id, edge)}
          {...(shown.splitView.groupBySession.has(session.id) ? { onRemoveFromSplit: () => shown.splitView.removeFromSplit(session.id) } : {})}
          api={shown.api}
          {...(shown.runTarget === null ? {} : { runTarget: shown.runTarget })}
          searchShortcutActive={active}
          {...(settings.fontSize === undefined
            ? {}
            : { fontSize: settings.fontSize })}
          {...(settings.browserScrollbackLines === undefined
            ? {}
            : { scrollbackLines: settings.browserScrollbackLines })}
          osc52Enabled={settings.osc52 ?? false}
          vpnProfile={vpnProfile}
          jisYenBackslash={settings.jisYenBackslash ?? false}
          composerEnterSends={settings.composerEnterSends ?? false}
          conversationView={settings.conversationView ?? "terminal"}
          conversationEnterSends={settings.conversationEnterSends ?? true}
          conversationAutoLoadEarlier={settings.conversationAutoLoadEarlier ?? true}
          conversationBackground={settings.conversationBackground ?? true}
          conversationTint={settings.conversationTint}
          conversationBackgroundImage={settings.conversationBackgroundImage ?? ""}
          conversationBackgroundColor={settings.conversationBackgroundColor ?? ""}
          conversationLook={conversationLookOf(settings)}
          onScreen={onScreen && visible}
          offlineNoticeShown={disconnection.shown === null}
          engineReachable={refusalOver === null}
          ligatures={settings.ligatures ?? false}
          statusLine={settings.statusLine ?? true}
          commandMarks={settings.commandMarks ?? true}
          stickyCommand={settings.stickyCommand ?? true}
          commandScrollbarMarks={settings.commandScrollbarMarks ?? true}
          programBackgroundFill={programBackgroundFillOf(settings)}
          programBackgroundHeader={settings.programBackgroundHeader ?? true}
          terminalIdentity={terminalIdentityOf(settings)}
          onOsc52Change={onOSC52Change}
          {...(onScreen ? { onForwardsChanged: terminalSessions.refresh } : {})}
          {...(appearance.palette === ""
            ? {}
            : { palette: appearance.palette })}
          lightPalette={appearance.lightPalette}
          {...(appearance.font === "" ? {} : { font: appearance.font })}
          fontFamily={appearance.fontFamily}
          {...(appearance.background === ""
            ? {}
            : { background: appearance.background, backgroundLibrary: appearance.backgroundFromConnection ? "shownEngine" as const : "thisMachine" as const })}
          {...(appearance.tint === undefined
            ? {}
            : { tint: appearance.tint })}
          backgroundColor={appearance.backgroundColor}
          look={terminalLookOf(session.alias === undefined ? undefined : shown.hostAppearance.get(session.alias), settings.appearance)}
          operation={terminalOperationOf(settings)}
          display={terminalDisplayOf(settings)}
          copyOnSelect={settings.copyOnSelect ?? true}
          rightClickPaste={settings.rightClickPaste ?? true}
          webgl={settings.webgl ?? true}
          {...(onScreen ? { onExit: (exit: ExitReport) => terminalSessions.markExited(session.id, exit), onProgramStateChanged: terminalSessions.programStateChanged } : {})}
          onReconnect={() => terminalSessions.reconnect(session.id)}
          onStopReconnect={() => terminalSessions.stopReconnect(session.id)}
          onCloseSession={() => {
            if (sessionClosing === null) void terminalSessions.close(session.id);
            else sessionClosing.closeSession(session.id);
          }}
          onAnswerHostKey={(fingerprint, accept) => terminalSessions.answerHostKey(session.id, fingerprint, accept)}
          onAnswerPasswordSave={(save) => terminalSessions.answerPasswordSave(session.id, save)}
          onOpenRemotePath={onOpenRemotePath}
          onOpenSnippet={onOpenSnippet}
          onOpenNavigation={onOpenNavigation}
          {...(onScreen && activeSessionId === session.id ? { onOpenSessionOverview: overview.open, sessionOverviewOrigin: overview.origin } : {})}
        />
        </Suspense>
      </div>
    );
  };

  const retainedTerminals = settings.retainedTerminals ?? defaultRetainedTerminals;
  const overview = useTerminalScreenOverview({ runTarget, visible, session, listed: [...kept.values()], entries: overviewEntries, onShowSession });
  return <ScreenPreviewStoreContext.Provider value={overview.previews}><div ref={overview.frame} className="relative h-full">
    {/* One list, keyed by run target: a run target's terminals keep their place in the tree when it goes behind
        another and when it comes back, so React does not mount them again. */}
    {[...kept.values()].map((shown) => shown.runTarget === runTarget ? (
      // What the refusing engine listed before cannot be used, so it is kept out of reach, and out of sight: the panel
      // ends above a phone's floating bottom bar so the bar stays usable, and the terminal's key bar and composer
      // would show around the bar. Hidden, not removed, the terminals keep their size and output for when the engine
      // answers again.
      <div key={runTarget ?? ""} className={refusal === null ? "h-full" : "invisible h-full"} inert={shownRefusal !== null}>
        <SessionEngineContext.Provider value={shown.runTarget}>
          <TerminalSplitView splitView={shown.splitView} sessions={shown.sessions} retainedTerminals={retainedTerminals} renderTerminal={terminalRenderer(shown, usable)} />
        </SessionEngineContext.Provider>
      </div>
    ) : (
      <div key={shown.runTarget ?? ""} data-kept-run-target={shown.runTarget ?? ""} aria-hidden="true" inert className="invisible absolute inset-0">
        <SessionEngineContext.Provider value={shown.runTarget}>
          <TerminalSplitView splitView={shown.splitView} sessions={shown.sessions} retainedTerminals={retainedTerminals} renderTerminal={terminalRenderer(shown, false)} behind />
        </SessionEngineContext.Provider>
      </div>
    ))}
    {visible && waitingForEngine ? (
      <RunTargetConnectingPanel
        key={runTarget ?? ""}
        alias={runTarget}
        awaitingEngine={runTarget !== null && runTargetLink.connectedEngines.has(runTarget)}
        onUseThisMachine={() => runTargets.select(null)}
      />
    ) : null}
    {!visible || runTarget === null || shownRefusal === null ? null : <RunTargetRefusalPanel
      alias={runTarget}
      refusal={shownRefusal}
      {...(disconnection.shown === null ? {} : { onDismiss: disconnection.dismiss })}
      refusedAt={terminalSessions.remoteRefusalAt}
      api={runTargets.api}
      localVersion={runTargets.localVersion}
      vaultRevision={runTargets.vaultUnlock.revision}
      onReconnect={terminalSessions.refresh}
      onUseThisMachine={() => runTargets.select(null)}
      onUnlocked={runTargets.vaultUnlock.unlocked}
      onOpenVault={onOpenVault}
      onOpenEngineInfo={() => runTargets.engineInfo.ask(runTarget)}
      onOpenThisMachineUpdate={onOpenThisMachineUpdate} />}
    <SessionOverview controls={overview.controls} entries={overviewEntries} previews={overview.previews} />
  </div></ScreenPreviewStoreContext.Provider>;
}
