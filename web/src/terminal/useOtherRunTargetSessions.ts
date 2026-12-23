import { keepChosenScreenPresets } from "../settings/remoteSessionScreenPresets";
import { useCallback, useEffect, useRef, useState } from "react";
import { createReadScope, type ReadScope } from "../api/readScope";
import { engineTerminalBase, type RemoteEnginesApi } from "../api/remoteEngines";
import { runTargetTerminalSessionsApi, terminalSessionsApi, type TerminalSession, type TerminalSessionsApi } from "../api/terminalSessions";
import { createTerminalWorkspacesApi, terminalWorkspacesApi, type TerminalWorkspace, type TerminalWorkspacesApi } from "../api/terminalWorkspaces";
import { usePolling } from "../ui/usePolling";
import type { IsCurrentRequest } from "../ui/useRequestGeneration";
import { noteNotificationVersions, type NotificationVersions } from "./runTargetUnread";

// otherRunTargetsPollMs は、画面に出していない sshc エンジンを読む間隔である。読むのは、通知の印と、畳んだ
// サイドバーの点のためで、数秒遅れても困らない。読むたびに SSH を通る。
const otherRunTargetsPollMs = 15_000;
// otherRunTargetsShownPollMs は、状態ごとの並びがほかのエンジンのセッションを出しているあいだの間隔である。
// ユーザーが見ている一覧なので、待っている・終わったが出るまでを短くする。
const otherRunTargetsShownPollMs = 5_000;

// RunTargetSessions は、画面が選んでいない sshc エンジン1つのセッションとワークスペースである。runTarget の null は
// このマシン。リモートセッションを選んでいるあいだだけ入る。
export type RunTargetSessions = {
  runTarget: string | null;
  sessions: TerminalSession[];
  workspaces: TerminalWorkspace[];
};

export type OtherRunTargetSessions = {
  // unread は、このブラウザが前に読んだあとに通知（OSC 9・99・777）を受けたリモートセッションである。選ぶと消える。
  unread: ReadonlySet<string>;
  others: readonly RunTargetSessions[];
};

type RunTargetApis = { sessions: TerminalSessionsApi; workspaces: TerminalWorkspacesApi };

function apisOf(runTarget: string | null, reads: ReadScope): RunTargetApis {
  if (runTarget === null) return { sessions: terminalSessionsApi, workspaces: terminalWorkspacesApi };
  return { sessions: runTargetTerminalSessionsApi(runTarget, reads), workspaces: createTerminalWorkspacesApi(engineTerminalBase(runTarget), reads) };
}

async function readRunTarget(runTarget: string | null, reads: ReadScope): Promise<RunTargetSessions | null> {
  const apis = apisOf(runTarget, reads);
  const [sessions, workspaces] = await Promise.all([
    apis.sessions.terminalSessions().catch(() => null),
    apis.workspaces.list().catch(() => null),
  ]);
  if (sessions === null || workspaces === null) return null;
  return { runTarget, sessions: sessions.sessions, workspaces: workspaces.workspaces };
}

// useOtherRunTargetSessions は、画面が選んでいない sshc エンジンのセッションを読む。このマシンのエンジンが接続して
// いるものだけを読むので、読んでも接続を始めたりパスワードを尋ねたりしない。リモートセッションを選んでいるあいだは、
// このマシンのセッションも読む。
//
// 前に読んだあとに通知を受けたエンジンには、unread で印を付ける。選ぶと印は消え、そのセッションが自分の印を出す。
export function useOtherRunTargetSessions({ api, selected, enabled, listShown }: {
  api: RemoteEnginesApi;
  selected: string | null;
  enabled: boolean;
  // listShown は、状態ごとの並びが、ほかのエンジンのセッションを出しているか。
  listShown: boolean;
}): OtherRunTargetSessions {
  const [unread, setUnread] = useState<ReadonlySet<string>>(() => new Set());
  const [others, setOthers] = useState<readonly RunTargetSessions[]>([]);
  const seen = useRef(new Map<string, NotificationVersions>());
  const shown = useRef(selected);

  useEffect(() => {
    // The run target now on screen starts over from what it shows; the one left starts over from its next read.
    if (shown.current !== null) seen.current.delete(shown.current);
    if (selected !== null) seen.current.delete(selected);
    shown.current = selected;
    // 選んだエンジンは、もうほかのエンジンではない。前に選んでいたものは、次に読んだときに入る。
    setOthers((current) => current.filter((other) => other.runTarget !== selected));
    if (selected === null) return;
    setUnread((current) => {
      if (!current.has(selected)) return current;
      const next = new Set(current);
      next.delete(selected);
      return next;
    });
  }, [selected]);

  // 選び直すと、前の選択で始めた読み取りは使わないので終わらせる。答えないエンジンの答えを待つあいだ、次の読み取りが
  // 始まらないためである。
  const [reads] = useState(createReadScope);
  useEffect(() => () => reads.end(), [reads, selected]);

  const read = useCallback(async (isCurrent: IsCurrentRequest) => {
    const listed = await api.list();
    // ほかのタブで選び直した画面のプリセットと表示も、ここで追い付く。
    keepChosenScreenPresets(listed);
    const watched = listed.engines.filter((engine) => engine.connected && engine.alias !== selected).map((engine) => engine.alias);
    for (const alias of [...seen.current.keys()]) {
      if (!watched.includes(alias)) seen.current.delete(alias);
    }
    const targets: (string | null)[] = selected === null ? watched : [null, ...watched];
    const lists = (await Promise.all(targets.map((runTarget) => readRunTarget(runTarget, reads)))).filter((list): list is RunTargetSessions => list !== null);
    // 読んでいるあいだにエンジンを選び直したら、この読みは選ぶ前のもので、今選んでいるエンジンを含みうる。
    if (!isCurrent() || shown.current !== selected) return;
    const notified: string[] = [];
    for (const list of lists) {
      if (list.runTarget === null) continue;
      const noted = noteNotificationVersions(seen.current.get(list.runTarget), list.sessions);
      seen.current.set(list.runTarget, noted.seen);
      if (noted.notified) notified.push(list.runTarget);
    }
    setOthers(lists);
    if (notified.length > 0) setUnread((current) => new Set([...current, ...notified]));
  }, [api, reads, selected]);

  usePolling((isCurrent) => read(isCurrent), { intervalMs: listShown ? otherRunTargetsShownPollMs : otherRunTargetsPollMs, enabled });
  // 読み始めと、選び直したときは、間隔を待たずに読む。前に選んでいたエンジンのセッションが、状態ごとの並びから
  // 消えたままにならないように。
  useEffect(() => {
    if (!enabled) {
      setOthers([]);
      return;
    }
    let current = true;
    void read(() => current).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [enabled, read]);
  return { unread, others };
}
