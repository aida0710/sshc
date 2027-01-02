import { useCallback, useEffect, useRef, useState } from "react";
import { usePolling } from "../ui/usePolling";
import { useRequestGeneration, type IsCurrentRequest } from "../ui/useRequestGeneration";
import { useStillInUse } from "../ui/useStillInUse";
import { ApiError, failureCode } from "../api/client";
import type {
  OpenTerminalSessionRequest,
  TerminalSession,
  TerminalSessionList,
  TerminalSessionPlace,
  TerminalSessionsApi as SessionsApi,
} from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { hostKeyProblemMessages } from "../shell/hostKeyProblems";
import { closedSessionsOf, type ClosedSession } from "./closedSessions";
import type { ExitReport } from "./stream";
import { sessionsAfterMove } from "./workspaceGrouping";

// A hop or an authentication prompt should appear as soon as a person can
// notice it; a settled list only needs to catch exits and notifications.
const connectingPollIntervalMs = 500;
export const sessionListPollIntervalMs = 2_000;

export type TerminalSessionsApi = Pick<
  SessionsApi,
  "terminalSessions" | "openTerminalSession" | "reconnectTerminalSession" | "setTerminalSessionTitle"
  | "closeTerminalSessionWithUndo" | "undoCloseTerminalSession"
  | "stopTerminalReconnect" | "answerTerminalHostKey" | "answerTerminalPasswordSave" | "moveTerminalSession"
>;

// SessionCloseResult は、閉じた結果である。undoable は戻せる閉じ方をしたもの（closed はそのセッション）、closed は
// 設定が取り消しをオフにしていてすぐ止まったもの、failed は閉じられなかったもの（理由は problem が言う）。
export type SessionCloseResult = { kind: "undoable"; closed: ClosedSession } | { kind: "closed" } | { kind: "failed" };

// SessionUndoCloseResult は、閉じたセッションを戻すよう頼んだ結果である。expired は、取り消せる時間が過ぎたか、ほかの
// 画面が先に戻したので、もう戻せない。failed は、上限で断られたか、エンジンに届かなかったなどで、取り消せる時間の
// あいだはもう一度頼める。
export type SessionUndoCloseResult = "restored" | "expired" | "failed";

// closeNotUndoableCode は、閉じたセッションをもう持っていないときに、エンジンが答える code である。
const closeNotUndoableCode = "terminal_close_not_undoable";

export type TerminalSessionsState = {
  sessions: TerminalSession[];
  // closed は、閉じたが、まだ戻せるセッションである。新しく閉じた順。
  closed: ClosedSession[];
  maxSessions: number;
  busy: boolean;
  problem: string;
  // dismissProblem は、ユーザーが［×］で problem を消す。problem は次の操作まで残るので、消す手段を持たせる。
  dismissProblem: () => void;
  // remoteRefusal is why the run target's engine refused to list its sessions;
  // null while it lists them. remoteRefusalAt is when it last refused.
  remoteRefusal: ApiError | null;
  remoteRefusalAt: Date | null;
  // openingRefused は、ユーザーがセッションを開こうとして断られ、そのあと一覧をまだ読めていないかである。
  openingRefused: boolean;
  // opening is true while a session is being opened. On a run target that may
  // last as long as the SSH connection to it takes to fail.
  opening: boolean;
  // loaded is true once the engine in use has answered a listing (or a
  // change), whether it listed its sessions or refused.
  loaded: boolean;
  // listReceived は、sessions が、今のエンジンから受け取った一覧かである。選んでから断られてばかりのあいだは false で、
  // sessions が空でも、セッションが無いという意味ではない。
  listReceived: boolean;
  // restoreOffer names the engine's offer to reopen the sessions from before
  // it last stopped, while that waits for an answer. A new name means a new
  // engine: one that restarted while this screen kept listing it.
  restoreOffer: string | undefined;
  rename: (id: string, title: string) => Promise<boolean>;
  unpinTitle?: (id: string) => Promise<boolean>;
  open: (request: OpenTerminalSessionRequest) => Promise<TerminalSession | null>;
  // openEach opens a session for each request in turn and hands each one to opened as it opens. What could not be
  // opened is said in one problem that names the connections. A run target that refuses refuses the rest as well, so
  // the requests from that one on come back unopened, for opening once it lets them.
  openEach: (
    requests: readonly OpenTerminalSessionRequest[],
    opened: (session: TerminalSession) => void,
  ) => Promise<OpenTerminalSessionRequest[]>;
  reconnect: (id: string) => Promise<boolean>;
  stopReconnect: (id: string) => Promise<boolean>;
  // answerHostKey answers whether to trust the key a connecting session asks about (its hostKeyQuestion).
  answerHostKey: (id: string, fingerprint: string, accept: boolean) => Promise<boolean>;
  // answerPasswordSave answers whether to save the password typed for this session (its passwordSaveQuestion). It says
  // false when the answer could not be stored, and the question stays open.
  answerPasswordSave: (id: string, save: boolean) => Promise<boolean>;
  // close は、画面で閉じたセッションを一覧から外す。エンジンは、設定の時間のあいだ戻せるように持っておく。
  close: (id: string) => Promise<SessionCloseResult>;
  // undoClose は、閉じたセッションを一覧の元の位置に戻す。戻せなければ理由を problem に出す。
  undoClose: (id: string) => Promise<SessionUndoCloseResult>;
  // closeAll は、すべてのセッションを閉じ、そのうちエンジンが戻せるように持っているものを返す。取り消せる時間が
  // オフなら、エンジンはすぐ止めるので空を返す。
  closeAll: () => Promise<ClosedSession[]>;
  refresh: () => Promise<void>;
  // markExited records how a session ended as soon as its stream says so,
  // before the next list shows it.
  markExited: (id: string, exit: ExitReport) => void;
  // programStateChanged reads the list again as soon as a session's stream shows that its OSC 9;4 progress changed
  // or that its program said what it is doing (OSC 7501), so the mark in its row changes with the pane beside it
  // instead of on the next poll.
  programStateChanged: () => void;
  // moveSession は、セッションを place へ移す。並びはエンジンが持つので、ほかのブラウザやマシンからも同じ順に見える。
  moveSession: (id: string, place: TerminalSessionPlace) => Promise<boolean>;
};

// noSessions is what is handed out before the engine in use answers. It is one
// array, so that hooks depending on the list do not run again on every render.
const noSessions: TerminalSession[] = [];
const noClosedSessions: ClosedSession[] = [];

export function useTerminalSessions(
  api: TerminalSessionsApi,
  translate: Translate,
  enabled = true,
): TerminalSessionsState {
  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [closed, setClosed] = useState<ClosedSession[]>([]);
  const [maxSessions, setMaxSessions] = useState(0);
  const [restoreOffer, setRestoreOffer] = useState<string | undefined>(undefined);
  const [pendingOperations, setPendingOperations] = useState(0);
  // openingApis は、セッションを開く答えを待っている要求の宛先である。1つの要求に1つ入れる。エンジンを選び直したあとも
  // 待っている前のエンジンの要求を、今のエンジンで開いている途中とは数えない。
  const [openingApis, setOpeningApis] = useState<readonly TerminalSessionsApi[]>([]);
  // The problem of an operation belongs to the engine it was asked of. Choosing another engine hands this state to that
  // one, so an open still waiting on the previous engine that fails after the switch is not reported under the next.
  const [operationProblem, setOperationProblem] = useState({ api, text: "" });
  const problem = operationProblem.api === api ? operationProblem.text : "";
  const setProblem = useCallback((text: string) => {
    setOperationProblem((current) => current.api === api ? { api, text } : current);
  }, [api]);
  const dismissProblem = useCallback(() => setProblem(""), [setProblem]);
  const [listFailure, setListFailure] = useState<{ api: TerminalSessionsApi; error: ApiError; at: Date; whileOpening: boolean } | null>(null);
  // The terminal area must never attribute the previous engine's refusal
  // to the newly selected one, even before the reset effect has run.
  const currentFailure = listFailure?.api === api ? listFailure : null;
  const remoteRefusal = currentFailure?.error ?? null;
  const remoteRefusalAt = currentFailure?.at ?? null;
  const openingRefused = currentFailure?.whileOpening ?? false;
  // answeredApi is the engine whose answer `sessions` holds. The previous
  // engine's list is not handed out under a new one, not even in the render
  // that switches, before the reset below has run.
  const [answeredApi, setAnsweredApi] = useState<TerminalSessionsApi | null>(null);
  const loaded = answeredApi === api;
  const [listedApi, setListedApi] = useState<TerminalSessionsApi | null>(null);
  const listReceived = listedApi === api;
  const refreshGeneration = useRequestGeneration();
  const mutationGeneration = useRequestGeneration();
  const busy = pendingOperations > 0;
  // 操作の答えを待つあいだに、エンジンを選び直せる。操作は始めたときのエンジンへ最後まで送るが、その答えは、
  // stillInUse が false なら、今のエンジンの一覧にも、読み取りの途中の答えにも触らせない。
  const stillInUse = useStillInUse(api);

  const beginOperation = useCallback(() => {
    setPendingOperations((current) => current + 1);
  }, []);

  const finishOperation = useCallback(() => {
    setPendingOperations((current) => Math.max(0, current - 1));
  }, []);

  const beginMutation = useCallback((): IsCurrentRequest => {
    if (!stillInUse()) return () => false;
    // A response from a list request which began before this mutation cannot
    // describe its result.
    refreshGeneration.retire();
    return mutationGeneration.begin();
  }, [mutationGeneration, refreshGeneration, stillInUse]);

  const adoptMutationListing = useCallback((
    listed: TerminalSessionList,
    isCurrent: IsCurrentRequest,
  ): boolean => {
    if (!isCurrent()) return false;
    // A mutation response describes state after the requested change. Retire
    // every list request that started before this response so a slow poll
    // cannot resurrect a closed session or restore an old title/state.
    refreshGeneration.retire();
    setSessions(listed.sessions);
    setClosed(closedSessionsOf(listed, Date.now()));
    setMaxSessions(listed.maxSessions);
    setRestoreOffer(listed.restoreOffer);
    setAnsweredApi(api);
    setListedApi(api);
    return true;
  }, [api, refreshGeneration]);

  const refresh = useCallback(async () => {
    if (!enabled || !stillInUse()) return;
    const isCurrent = refreshGeneration.begin();
    try {
      const listed = await api.terminalSessions();
      if (!isCurrent()) return;
      setSessions(listed.sessions);
      setClosed(closedSessionsOf(listed, Date.now()));
      setMaxSessions(listed.maxSessions);
      setRestoreOffer(listed.restoreOffer);
      setListedApi(api);
      setListFailure(null);
    } catch (error) {
      // A run-target engine that cannot be reached would otherwise look like
      // one with no sessions. This machine's own list keeps failing quietly:
      // the next poll reads it again.
      if (isCurrent() && isRunTargetRefusal(error)) {
        // 開こうとして断られたことは、一覧を読めるまで言い続ける。
        setListFailure((before) => ({ api, error, at: new Date(), whileOpening: before?.api === api && before.whileOpening }));
      }
    } finally {
      if (isCurrent()) setAnsweredApi(api);
    }
  }, [api, enabled, refreshGeneration, stillInUse]);

  // applyMutation runs one request whose response is the listing after the
  // change. A response that lost the race to a newer mutation is discarded in
  // favour of a fresh list. Callers only say what to show when it fails.
  const applyMutation = useCallback(async (
    request: () => Promise<TerminalSessionList>,
    reportFailure: (error: unknown) => Promise<void> | void,
  ): Promise<boolean> => {
    beginOperation();
    const isCurrent = beginMutation();
    try {
      const listed = await request();
      if (!adoptMutationListing(listed, isCurrent)) await refresh();
      return true;
    } catch (error) {
      await reportFailure(error);
      return false;
    } finally {
      finishOperation();
    }
  }, [adoptMutationListing, beginMutation, beginOperation, finishOperation, refresh]);

  // Connection problems carry a fixed code the catalogue can translate; the
  // list is refreshed as well because the session state changed underneath.
  // A run-target engine that could not be reached is not one of them: the list
  // read next says whether it still cannot be, and stops saying so once it answers.
  const reportConnectionFailure = useCallback(async (error: unknown) => {
    if (!isRunTargetRefusal(error)) setProblem(translate(terminalProblemKey(failureCode(error))));
    await refresh();
  }, [refresh, setProblem, translate]);

  // A different api is another engine: what the last one listed is not shown
  // while the new list is read.
  useEffect(() => {
    refreshGeneration.retire();
    mutationGeneration.retire();
    // 空にした一覧を、読み終えた一覧として渡さない。相手が答える前に元のエンジンへ戻ると、前の答えの印だけが残って
    // いて、開いているセッションが閉じたものとして片付けられるためである。
    setAnsweredApi(null);
    setListedApi(null);
    setSessions([]);
    setClosed([]);
    setMaxSessions(0);
    setRestoreOffer(undefined);
    setOperationProblem({ api, text: "" });
    setListFailure(null);
  }, [api, mutationGeneration, refreshGeneration]);

  useEffect(() => {
    void refresh();
    return () => {
      refreshGeneration.retire();
    };
  }, [refresh, refreshGeneration]);

  const connectionInProgress = sessions.some(
    (session) => session.state === "connecting" || (session.state === "reconnecting" && session.reconnect?.waitingForNetwork !== true),
  );

  // Only while a session is connecting or reconnecting does the list switch to
  // the faster interval, for the reason given at connectingPollIntervalMs. A wait
  // for the network has no steps to show and may last long, on a phone's battery.
  // Terminal notifications must still be observed while the app is in the
  // background; that is precisely when delivering them is useful. An empty or
  // refused list is read again too: another browser, a machine that uses this
  // engine as its run target, or `sshc terminal create` can open a session
  // here, and an engine that restarted for an update comes back with none.
  // That is only while the page is shown: each read may wait on an SSH
  // connection to a host that does not answer, and nothing in a hidden page
  // needs it.
  usePolling(refresh, {
    intervalMs: connectionInProgress ? connectingPollIntervalMs : sessionListPollIntervalMs,
    enabled,
    whileHidden: sessions.length > 0,
  });

  // openOne asks the engine for one session and lists it as soon as it is made. A run target that could not be reached
  // is shown where the session would have appeared, as when its list cannot be read, rather than as a line in the
  // sidebar: that line would stay after the engine answers. Every other failure is the caller's to say.
  // 待つあいだにエンジンを選び直していたら、開いたセッションを返すだけにする。前のエンジンの一覧は、戻ったときに読む。
  const openOne = useCallback(
    async (request: OpenTerminalSessionRequest): Promise<{ session: TerminalSession } | { error: unknown }> => {
      beginOperation();
      setOpeningApis((current) => [...current, api]);
      try {
        const opened = await api.openTerminalSession(request);
        if (!stillInUse()) return { session: opened.session };
        // Any listing requested before the engine created this session cannot
        // contain it. Retire those and show the session now, so a workspace
        // pane given its ID never finds it missing from the list.
        beginMutation();
        setSessions((current) =>
          current.some((session) => session.id === opened.session.id) ? current : [...current, opened.session],
        );
        // Hand the session back without waiting for the list to be read again,
        // so a caller that selects it does so in the render that lists it. A
        // wait here would show the new row for one round trip while the old
        // session is still selected, and a session shortcut pressed then would
        // move from the old one.
        void refresh();
        return { session: opened.session };
      } catch (error) {
        if (isRunTargetRefusal(error) && stillInUse()) setListFailure({ api, error, at: new Date(), whileOpening: true });
        return { error };
      } finally {
        setOpeningApis((current) => withoutOne(current, api));
        finishOperation();
      }
    },
    [api, beginMutation, beginOperation, finishOperation, refresh, stillInUse],
  );

  const open = useCallback(
    async (request: OpenTerminalSessionRequest): Promise<TerminalSession | null> => {
      setProblem("");
      const result = await openOne(request);
      if ("session" in result) return result.session;
      if (!isRunTargetRefusal(result.error)) setProblem(translate(terminalProblemKey(failureCode(result.error))));
      return null;
    },
    [openOne, setProblem, translate],
  );

  const openEach = useCallback(
    async (
      requests: readonly OpenTerminalSessionRequest[],
      opened: (session: TerminalSession) => void,
    ): Promise<OpenTerminalSessionRequest[]> => {
      setProblem("");
      const unopened = new Map<MessageKey, string[]>();
      let refused: OpenTerminalSessionRequest[] = [];
      for (const [index, request] of requests.entries()) {
        const result = await openOne(request);
        if ("session" in result) {
          opened(result.session);
          continue;
        }
        if (isRunTargetRefusal(result.error)) {
          refused = requests.slice(index);
          break;
        }
        const reason = terminalProblemKey(failureCode(result.error));
        // An engine at its session limit refuses the rest too, so they are not asked for one by one.
        const full = reason === "terminal.limitRefused";
        const names = (full ? requests.slice(index) : [request]).map(sessionRequestName);
        unopened.set(reason, [...(unopened.get(reason) ?? []), ...names]);
        if (full) break;
      }
      if (unopened.size > 0) {
        setProblem([...unopened].map(([reason, names]) =>
          translate("terminal.openFailedFor", { names: names.join(", "), reason: translate(reason) })).join(" "));
      }
      return refused;
    },
    [openOne, setProblem, translate],
  );

  const close = useCallback(
    async (id: string): Promise<SessionCloseResult> => {
      let listed: TerminalSessionList | null = null;
      const done = await applyMutation(async () => {
        listed = await api.closeTerminalSessionWithUndo(id);
        return listed;
      }, () => setProblem(translate("terminal.closeFailed")));
      if (!done || listed === null) return { kind: "failed" };
      const kept = closedSessionsOf(listed, Date.now()).find((session) => session.id === id);
      return kept === undefined ? { kind: "closed" } : { kind: "undoable", closed: kept };
    },
    [api, applyMutation, setProblem, translate],
  );

  const undoClose = useCallback(
    async (id: string): Promise<SessionUndoCloseResult> => {
      setProblem("");
      let refusal = "";
      const restored = await applyMutation(() => api.undoCloseTerminalSession(id), async (error) => {
        refusal = failureCode(error);
        setProblem(translate(undoCloseProblemKey(refusal)));
        await refresh();
      });
      if (restored) return "restored";
      return refusal === closeNotUndoableCode ? "expired" : "failed";
    },
    [api, applyMutation, refresh, setProblem, translate],
  );

  const reconnect = useCallback(
    async (id: string): Promise<boolean> => {
      setProblem("");
      return applyMutation(() => api.reconnectTerminalSession(id), reportConnectionFailure);
    },
    [api, applyMutation, reportConnectionFailure, setProblem],
  );

  const stopReconnect = useCallback(
    async (id: string): Promise<boolean> => {
      setProblem("");
      return applyMutation(() => api.stopTerminalReconnect(id), reportConnectionFailure);
    },
    [api, applyMutation, reportConnectionFailure, setProblem],
  );

  const answerHostKey = useCallback(
    async (id: string, fingerprint: string, accept: boolean): Promise<boolean> => {
      setProblem("");
      return applyMutation(() => api.answerTerminalHostKey(id, { fingerprint, accept }), async (error) => {
        // The question closed first (answered in the terminal, or the connection went on); the list shows where it is.
        if (failureCode(error) === "terminal_no_host_key_question") {
          await refresh();
          return;
        }
        await reportConnectionFailure(error);
      });
    },
    [api, applyMutation, refresh, reportConnectionFailure, setProblem],
  );

  const answerPasswordSave = useCallback(
    async (id: string, save: boolean): Promise<boolean> => {
      let answered = true;
      await applyMutation(() => api.answerTerminalPasswordSave(id, { save }), async (error) => {
        // The question was over first (its time passed, or another screen answered it); the list says so.
        answered = failureCode(error) === "terminal_no_password_save_question";
        await refresh();
      });
      return answered;
    },
    [api, applyMutation, refresh],
  );

  const closeAll = useCallback(async (): Promise<ClosedSession[]> => {
    // closeSession は、1つのセッションを閉じ、閉じたあとの一覧を返す。断られたら null を返し、あとで一覧と比べる。
    const closeSession = async (id: string): Promise<TerminalSessionList | null> => {
      try {
        const isCurrent = beginMutation();
        const listed = await api.closeTerminalSessionWithUndo(id);
        if (!adoptMutationListing(listed, isCurrent)) await refresh();
        return listed;
      } catch {
        return null;
      }
    };
    beginOperation();
    try {
      // エンジンは、閉じる要求に答える前に一覧から外すので、1つのセッションに1回閉じれば足りる。
      const refusedIds = new Set<string>();
      const closedIds = new Set<string>();
      let latest: TerminalSessionList | null = null;
      for (const session of sessions) {
        const listed = await closeSession(session.id);
        if (listed === null) {
          refusedIds.add(session.id);
          continue;
        }
        closedIds.add(session.id);
        latest = listed;
      }
      // 一覧の closed には、前に1つずつ閉じたものも載る。ここで閉じたものだけを返す。
      const closedHere = latest === null ? [] : closedSessionsOf(latest, Date.now()).filter((closed) => closedIds.has(closed.id));
      if (refusedIds.size === 0) return closedHere;
      // A close is also refused for a session that already went away, so only
      // one still listed afterwards was left open.
      const isCurrent = beginMutation();
      const listed = await api.terminalSessions().catch(() => null);
      if (listed !== null && !adoptMutationListing(listed, isCurrent)) await refresh();
      const leftOpen = listed === null || listed.sessions.some((session) => refusedIds.has(session.id));
      if (leftOpen) setProblem(translate("terminal.closeFailed"));
      return closedHere;
    } finally {
      finishOperation();
    }
  }, [adoptMutationListing, api, beginMutation, beginOperation, finishOperation, refresh, sessions, setProblem, translate]);

  // 名前の変更の失敗は、名前を打った欄（サイドバーの行）が理由を出すので、一覧の知らせには入れない。
  const rename = useCallback(
    (id: string, title: string): Promise<boolean> =>
      applyMutation(() => api.setTerminalSessionTitle(id, title), () => undefined),
    [api, applyMutation],
  );

  const unpinTitle = useCallback(
    (id: string): Promise<boolean> =>
      applyMutation(() => api.setTerminalSessionTitle(id, null), () => setProblem(translate("terminal.renameFailed"))),
    [api, applyMutation, setProblem, translate],
  );

  // リモートセッションではエンジンの答えが SSH 越しに届くので、答えを待たずに一覧を移したあとの順にする。待つと、
  // ドラッグで落とした行が一度元の場所に戻って見える。断られたら（前に置くセッションを別の画面が閉じたなど）、
  // 一覧を読み直して今の並びに戻す。
  const moveSession = useCallback(
    (id: string, place: TerminalSessionPlace): Promise<boolean> => {
      setSessions((current) => sessionsAfterMove(current, id, place));
      return applyMutation(() => api.moveTerminalSession(id, place), async () => {
        setProblem(translate("workspace.moveFailed"));
        await refresh();
      });
    },
    [api, applyMutation, refresh, setProblem, translate],
  );

  const markExited = useCallback((id: string, exit: ExitReport) => {
    beginMutation();
    setSessions((current) =>
      current.map((session) =>
        session.id === id && session.exited === undefined
          ? { ...session, state: "exited", exited: { ...exit, at: "" } }
          : session,
      ),
    );
    // The stream says how the program ended; only the list says why the session stopped (session.problem).
    void refresh();
  }, [beginMutation, refresh]);

  // The engine reads the output before it sends it on (internal/terminal/session.go pump), so a list read after the
  // stream showed the change has it. One read at a time: each read drops the answer of the one before it, so a program
  // that reports many times a second would otherwise leave no read to answer. A change seen while a read is out is
  // read once more after it.
  const programStateRead = useRef({ reading: false, changedSince: false });
  const programStateChanged = useCallback(() => {
    const read = programStateRead.current;
    if (read.reading) {
      read.changedSince = true;
      return;
    }
    read.reading = true;
    void (async () => {
      do {
        read.changedSince = false;
        await refresh();
      } while (read.changedSince);
      read.reading = false;
    })();
  }, [refresh]);

  return {
    sessions: loaded ? sessions : noSessions,
    closed: loaded ? closed : noClosedSessions,
    maxSessions, busy, problem, dismissProblem, remoteRefusal, remoteRefusalAt, openingRefused, opening: openingApis.includes(api), loaded, listReceived, restoreOffer,
    rename, unpinTitle, open, openEach, reconnect, stopReconnect, answerHostKey, answerPasswordSave, close, undoClose, closeAll, refresh, markExited,
    programStateChanged, moveSession,
  };
}

// withoutOne は、apis から api を1つだけ除く。同じエンジンへの要求が、ほかにもまだ待っていることがある。
function withoutOne(apis: readonly TerminalSessionsApi[], api: TerminalSessionsApi): readonly TerminalSessionsApi[] {
  const removed = apis.indexOf(api);
  return apis.filter((_, index) => index !== removed);
}

// sessionSlotsLeft is how many more sessions the engine in use lets open, counting those that have not ended; null until
// it has said its limit.
export function sessionSlotsLeft(state: Pick<TerminalSessionsState, "sessions" | "maxSessions">): number | null {
  if (state.maxSessions <= 0) return null;
  const live = state.sessions.filter((session) => session.exited === undefined).length;
  return Math.max(0, state.maxSessions - live);
}

// undoCloseProblemKey は、閉じたセッションを戻せなかった理由の文である。
function undoCloseProblemKey(code: string): MessageKey {
  switch (code) {
    case closeNotUndoableCode:
      return "terminal.undoCloseExpired";
    case "terminal_session_limit":
      return "terminal.undoCloseLimit";
    default:
      return "terminal.undoCloseFailed";
  }
}

// sessionRequestName is the connection a request opens, as the person named it.
function sessionRequestName(request: OpenTerminalSessionRequest): string {
  return request.alias ?? request.destination ?? request.kind;
}

// isRunTargetRefusal is true for a run-target engine that could not be reached or refused, as the remote_engine_
// codes say. That is the engine's state rather than one operation's outcome: remoteRefusal says it, until a list answers.
function isRunTargetRefusal(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code.startsWith("remote_engine_");
}

export function terminalProblemKey(code: string): MessageKey {
  if (Object.hasOwn(hostKeyProblemMessages, code)) return hostKeyProblemMessages[code]!;
  switch (code) {
    case "terminal_session_limit":
      return "terminal.limitRefused";
    case "alias_unresolvable":
      return "terminal.unresolvable";
    case "remote_working_directory_unsupported":
      return "terminal.remoteWorkingDirectoryUnsupported";
    case "local_working_directory_unavailable":
      return "terminal.localWorkingDirectoryUnavailable";
    case "jump_depth_exceeded":
      return "terminal.jumpDepthExceeded";
    case "identity_unavailable":
      return "terminal.identityUnavailable";
    case "authentication_unavailable":
      return "terminal.authenticationUnavailable";
    case "proxy_authentication_required":
      return "terminal.proxyAuthenticationRequired";
    case "authentication_cancelled":
      return "terminal.authenticationCancelled";
    case "authentication_rejected":
      return "terminal.authenticationRejected";
    case "route_misconfigured":
      return "terminal.routeMisconfigured";
    case "key_passphrase_required":
      return "terminal.keyPassphraseRequired";
    case "vpn_route_refused":
      return "terminal.vpnRouteRefused";
    case "vpn_route_disconnected":
      return "terminal.vpnRouteDisconnected";
    case "connect_failed":
      return "terminal.connectFailed";
    case "connect_refused":
      return "terminal.connectRefused";
    case "connect_timed_out":
      return "terminal.connectTimedOut";
    case "connect_host_not_found":
      return "terminal.connectHostNotFound";
    case "connect_no_network":
      return "terminal.connectNoNetwork";
    case "connect_host_unreachable":
      return "terminal.connectHostUnreachable";
    case "connect_closed":
      return "terminal.connectClosed";
    case "connect_closed_before_greeting":
      return "terminal.connectClosedBeforeGreeting";
    case "connect_forwarding_prohibited":
      return "terminal.connectForwardingProhibited";
    case "remote_engine_vault_locked":
      return "terminal.remoteVaultLocked";
    case "remote_engine_refused":
    case "remote_engine_unreachable":
    case "remote_engine_not_running":
    case "remote_engine_unproven":
    case "remote_engine_connect_failed":
      return "terminal.remoteEngineUnavailable";
    case "remote_engine_incompatible":
      return "terminal.remoteIncompatible";
    case "reconnect_failed":
      return "terminal.reconnectFailed";
    case "reconnect_exhausted":
      return "terminal.reconnectExhausted";
    case "reconnect_stopped":
      return "terminal.reconnectStopped";
    case "terminal_not_reconnecting":
      return "terminal.notReconnecting";
    default:
      return "terminal.openFailed";
  }
}
