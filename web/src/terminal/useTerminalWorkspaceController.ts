import { useCallback, useEffect, useRef } from "react";
import type { OpenTerminalSessionRequest } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import { sshSessionTarget } from "../connections/directDestination";
import type { Section } from "../routing/sectionRoute";
import { useStillInUse } from "../ui/useStillInUse";
import { duplicateSessionRequest } from "./duplicateSessionRequest";
import { useSplitView, type SplitRequest } from "../splitView/useSplitView";
import type { TerminalSessionsState } from "./sessions";
import type { OpeningTerminal, TerminalSize } from "./terminalSize";
import { useClosedSessionUndo } from "./useClosedSessionUndo";
import { useOpenAfterRemoteUnlock } from "./useOpenAfterRemoteUnlock";
import { topSessionId } from "./workspaceGrouping";

type TerminalWorkspaceControllerOptions = {
  terminalSessions: TerminalSessionsState;
  // workspaces are the run target's, in the sidebar's order, to know which
  // session is at the top of it.
  workspaces: readonly TerminalWorkspace[];
  runTarget?: string | null;
  section: Section | null;
  navigate: (section: Section) => void;
  closeNavigation: () => void;
  // vaultRevision counts the remote Vault unlocks, for a session refused while it was locked to open after one.
  vaultRevision?: number;
  // openingSize は、これから開いて画面に出すセッションの、ターミナルの大きさ（shell/useOpeningSize.ts）。
  openingSize?: (opening: OpeningTerminal) => TerminalSize | null;
};

const unknownSize = () => null;

export function useTerminalWorkspaceController({
  terminalSessions,
  workspaces,
  runTarget = null,
  section,
  navigate,
  closeNavigation,
  vaultRevision = 0,
  openingSize = unknownSize,
}: TerminalWorkspaceControllerOptions) {
  const splitView = useSplitView({ sessions: terminalSessions.sessions, sessionsLoaded: terminalSessions.listReceived, runTarget, maxSessions: terminalSessions.maxSessions });
  const { selectSession: setActiveSessionId, dispatch: dispatchSplit, openingPane } = splitView;
  const { activeSessionId } = splitView.state;
  const pendingSessionId = useRef<string | null>(null);
  // The session last shown on each run target (null is this machine), shown
  // again when the person comes back to it after its selection was cleared.
  const lastSessionByRunTarget = useRef(new Map<string | null, string>());

  useEffect(() => {
    if (activeSessionId === null) return;
    // Split view removes ended or deleted members and selects a surviving pane.
    if (splitView.state.root !== null && !("sessionId" in splitView.state.root)) return;
    if (terminalSessions.sessions.some((session) => session.id === activeSessionId)) {
      pendingSessionId.current = null;
      return;
    }
    // 開いた直後は一覧の再取得がまだ届いていない。取得が終わるまで選択を保ち、
    // 一覧の先頭へ勝手に戻らないようにする。
    if (pendingSessionId.current === activeSessionId) return;
    setActiveSessionId(null);
  }, [terminalSessions.sessions, activeSessionId, setActiveSessionId, splitView.state.root]);

  useEffect(() => {
    if (activeSessionId !== null) lastSessionByRunTarget.current.set(runTarget, activeSessionId);
  }, [activeSessionId, runTarget]);

  // With no session shown (the run target changed, or the shown one is gone),
  // the one last shown on this run target comes back while it is listed, and
  // otherwise the top of the sidebar.
  const lastShown = lastSessionByRunTarget.current.get(runTarget);
  const lastShownIsListed = lastShown !== undefined && terminalSessions.sessions.some((session) => session.id === lastShown);
  const sessionToShow = activeSessionId ?? (lastShownIsListed ? lastShown : topSessionId(workspaces, terminalSessions.sessions));
  useEffect(() => {
    if (activeSessionId === null && sessionToShow !== null) setActiveSessionId(sessionToShow);
  }, [activeSessionId, sessionToShow, setActiveSessionId]);
  // 非表示のワークスペースのセッションは、選ばれるまで出さない。ワークスペースを読むまでは、どれが非表示か分からないので、
  // 出すものがあるとみなして待つ。
  const workspacesUnread = terminalSessions.sessions.length > 0 && workspaces.length === 0;
  const hasSessionToShow = sessionToShow !== null || workspacesUnread;

  const showSession = useCallback(
    (id: string) => {
      pendingSessionId.current = id;
      setActiveSessionId(id);
      closeNavigation();
      navigate("Terminal");
      void terminalSessions.refresh().finally(() => {
        if (pendingSessionId.current === id) pendingSessionId.current = null;
      });
    },
    [closeNavigation, terminalSessions, navigate, setActiveSessionId],
  );

  // showOpened は、開いたセッションを出す。開くのを待つあいだにエンジンを選び直していたら、そのエンジンに戻ったときに
  // 出るよう選ぶだけにして、今見ている画面からターミナルへ移らない。
  const runTargetStillShown = useStillInUse(runTarget);
  const showOpened = useCallback(
    (id: string) => {
      if (runTargetStillShown()) showSession(id);
      else setActiveSessionId(id);
    },
    [runTargetStillShown, setActiveSessionId, showSession],
  );

  // ターミナルの画面は、一度セッションを出したら、ほかの画面を開いているあいだもバックグラウンドで保持する。選んで
  // いるエンジンにセッションが無くても、ほかのエンジンのターミナルを持っている（KeptTerminals）ので、外すと、
  // 戻ったときに全部作り直しになる。
  const heldTerminals = useRef(false);
  if (activeSessionId !== null) heldTerminals.current = true;
  const terminalScreenMounted = section === "Terminal" || heldTerminals.current;

  // atOpeningSize は、request を、開いてすぐ画面に出すターミナルの大きさで始めるものにする。シェルを既定の80桁で
  // 始めると、最初のプロンプトを出したあとで幅が変わり、mksh（Android のシェル）はプロンプトの最後の行だけを描き直して
  // 前半を消す。裏で開くセッションは、出すときの大きさが分からないので、既定の大きさのままにする。
  const atOpeningSize = useCallback(
    (request: OpenTerminalSessionRequest, pane?: OpeningTerminal["pane"]): OpenTerminalSessionRequest =>
      ({ ...request, ...openingSize({ alias: request.alias, pane }) }),
    [openingSize],
  );

  // openSession opens a session and shows it. On a run target, opening waits on
  // the SSH connection to that host, which takes until its timeout when the
  // host does not answer, so the terminal screen is shown at once: it says that
  // the host is being reached and, if it cannot be, why. On this machine a
  // failure stays on the current screen.
  const openAndShow = useCallback(
    async (request: OpenTerminalSessionRequest) => {
      const opened = await terminalSessions.open(atOpeningSize(request));
      if (opened !== null) showOpened(opened.id);
      return opened;
    },
    [atOpeningSize, showOpened, terminalSessions],
  );
  // openEachAndShow opens a session for each request and shows the first one as soon as it opens, while the others open
  // behind it. It hands back the requests a run target refused.
  const openEachAndShow = useCallback(
    (requests: readonly OpenTerminalSessionRequest[]) => {
      let shown = false;
      const sized = requests.map((request, index) => index === 0 ? atOpeningSize(request) : request);
      return terminalSessions.openEach(sized, (session) => {
        if (shown) return;
        shown = true;
        showOpened(session.id);
      });
    },
    [atOpeningSize, showOpened, terminalSessions],
  );
  const reopenRefused = useCallback(
    (requests: readonly OpenTerminalSessionRequest[]) =>
      requests.length === 1 ? openAndShow(requests[0]!) : openEachAndShow(requests),
    [openAndShow, openEachAndShow],
  );
  const { noteRefused } = useOpenAfterRemoteUnlock({
    runTarget, refusal: terminalSessions.remoteRefusal, vaultRevision, open: reopenRefused,
  });

  const openSession = useCallback(
    async (request: OpenTerminalSessionRequest) => {
      if (runTarget !== null) {
        closeNavigation();
        navigate("Terminal");
      }
      const opened = await openAndShow(request);
      if (opened === null) noteRefused([request]);
      return opened;
    },
    [closeNavigation, navigate, noteRefused, openAndShow, runTarget],
  );

  // workspaceId is where the session goes; without one the engine puts it in
  // the default workspace.
  const openLocalShell = useCallback(
    async (profileId?: string, cwd?: string, workspaceId?: string) => {
      await openSession({
        kind: "shell",
        ...(profileId === undefined ? {} : { profileId }),
        ...(cwd === undefined ? {} : { cwd }),
        ...(workspaceId === undefined ? {} : { workspaceId }),
      });
    },
    [openSession],
  );

  // cwd は、SFTP で開いているフォルダからターミナルを開くときの開始位置である。
  const openSSHSession = useCallback(
    async (alias: string, cwd?: string, workspaceId?: string) => {
      await openSession({
        kind: "ssh",
        ...sshSessionTarget(alias),
        ...(cwd === undefined ? {} : { cwd }),
        ...(workspaceId === undefined ? {} : { workspaceId }),
      });
    },
    [openSession],
  );

  // openSSHSessions opens a session for each of aliases, in that order, in the default workspace, as Connections does
  // for the connections chosen there or in a group. The first is shown as soon as it opens; on a run target the
  // terminal screen is shown at once, as openSession does.
  const openSSHSessions = useCallback(
    async (aliases: readonly string[]) => {
      if (aliases.length === 0) return;
      if (runTarget !== null) {
        closeNavigation();
        navigate("Terminal");
      }
      const refused = await openEachAndShow(
        aliases.map((alias): OpenTerminalSessionRequest => ({ kind: "ssh", ...sshSessionTarget(alias) })),
      );
      noteRefused(refused);
    },
    [closeNavigation, navigate, noteRefused, openEachAndShow, runTarget],
  );

  const duplicateSession = useCallback(
    async (id: string) => {
      const session = terminalSessions.sessions.find(
        (candidate) => candidate.id === id,
      );
      if (session === undefined) return null;
      return openSession(duplicateSessionRequest(session));
    },
    [terminalSessions.sessions, openSession],
  );

  // openSessionInSplit opens a session in a new pane beside another. It does not show the session first: selecting
  // one outside the split would put it in place of the panes, and the split would lose the session it goes beside.
  // The list already holds the new session in the render this split lands in (terminalSessions.open), so the split
  // does not take it for one that has ended.
  const openSessionInSplit = useCallback(
    async (request: OpenTerminalSessionRequest, place: SplitRequest) => {
      const opened = await terminalSessions.open(atOpeningSize(request, openingPane(place)));
      if (opened === null) return;
      dispatchSplit({ type: "split", sourceSessionId: opened.id, ...place });
      if (!runTargetStillShown()) return;
      closeNavigation();
      navigate("Terminal");
    },
    [atOpeningSize, closeNavigation, dispatchSplit, navigate, openingPane, runTargetStillShown, terminalSessions],
  );

  const revealTerminal = useCallback(() => {
    closeNavigation();
    navigate("Terminal");
  }, [closeNavigation, navigate]);
  const closedSessionUndo = useClosedSessionUndo({ terminalSessions, splitView, runTarget, revealTerminal });

  return {
    splitView,
    closedSessionUndo,
    activeSessionId,
    hasSessionToShow,
    terminalScreenMounted,
    showSession,
    openLocalShell,
    openSSHSession,
    openSSHSessions,
    duplicateSession,
    openSessionInSplit,
  };
}
