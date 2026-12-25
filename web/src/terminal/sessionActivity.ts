import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import type { Translate } from "../i18n/context";
import { programProgressText, rowProgramProgress } from "./programProgress";
import { programStatusText, rowProgramStatus, type SeenProgramStatus, type ShownProgramStatus } from "./programStatus";
import { onlyShellsStillRun } from "./settledProgramStatus";
import { exitedAbnormally, sessionRowStatusText, sessionShowsDestination } from "./sessionStatus";
import { terminalDisplayTitle } from "./terminalPresentation";
import { notificationText, type UnreadSessions } from "./terminalNotifications";
import { groupSessionsByWorkspace, workspaceDisplayName } from "./workspaceGrouping";

// サイドバーの「状態ごとの並び」（Activity）の、どのセッションをどのまとまりに置くかを決める。まとまりの順は、
// ユーザーが手を出す急ぎの順である。待っているもの、失敗したもの、まだ見ていない結果を残したもの、作業中のもの、
// そのほか。

export type ActivityGroup = "blocked" | "failed" | "done" | "working" | "other";

export const activityGroupOrder: readonly ActivityGroup[] = ["blocked", "failed", "done", "working", "other"];

// ActivitySession は、状態ごとの並びの行1つである。runTarget は、セッションを持つ sshc エンジン（null はこのマシン）。
export type ActivitySession = {
  session: TerminalSession;
  runTarget: string | null;
  workspaceName: string;
  // unread は、まだ見ていない通知（OSC 9・99・777）があるか。
  unread: boolean;
  // programStatus は、行に出すプログラムの状態（rowProgramStatus）。見た done と error は入らない。
  programStatus: ShownProgramStatus | null;
};

// RunTargetActivitySource は、1つの sshc エンジンのセッションと、行に出すために要るもの。
export type RunTargetActivitySource = {
  runTarget: string | null;
  sessions: readonly TerminalSession[];
  workspaces: readonly TerminalWorkspace[];
  unread: UnreadSessions;
  seenProgramStatus: SeenProgramStatus;
};

// activitySessions は、エンジンごとのセッションを、状態ごとの並びの行にする。隠したワークスペースのセッションは、
// ワークスペースごとの並びと同じく、出すと選んだときだけ入れる。
export function activitySessions({ sources, showHidden, t }: {
  sources: readonly RunTargetActivitySource[];
  showHidden: boolean;
  t: Translate;
}): ActivitySession[] {
  return sources.flatMap((source) =>
    groupSessionsByWorkspace(source.workspaces, source.sessions, showHidden).flatMap(({ workspace, sessions }) =>
      sessions.map((session) => ({
        session,
        runTarget: source.runTarget,
        workspaceName: workspaceDisplayName(t, workspace),
        unread: source.unread.has(session.id),
        programStatus: rowProgramStatus(session, source.seenProgramStatus),
      }))));
}

// activityGroupOf は、行を置くまとまりである。プログラムが言う状態を先に見る。接続の失敗と、失敗で終わった
// セッションは、行の印が赤になるものと同じく「失敗」に置く。
export function activityGroupOf(entry: ActivitySession): ActivityGroup {
  const { session, programStatus } = entry;
  if (programStatus?.state === "blocked") return "blocked";
  if (programStatus?.state === "error" || session.problem !== "" || exitedAbnormally(session)) return "failed";
  if (programStatus?.state === "done" || entry.unread) return "done";
  if (programStatus?.state === "working" || workingProgress(session)) return "working";
  return "other";
}

// workingProgress は、プログラムが OSC 9;4 で進めていると言っているか。止まった・失敗した進み具合は数えない。
function workingProgress(session: TerminalSession): boolean {
  const progress = rowProgramProgress(session);
  return progress !== null && (progress.state === "normal" || progress.state === "indeterminate");
}

// activityNeedsAttention は、ユーザーが手を出すまで先へ進まない行か。畳んだサイドバーの開くボタンの点に使う。
export function activityNeedsAttention(entry: ActivitySession): boolean {
  const group = activityGroupOf(entry);
  return group === "blocked" || group === "failed";
}

// activityChangedAt は、行の状態になった時刻である。分からなければ undefined。シェルを残して依頼を終えた Claude Code の
// 記録は、作業中になった時刻のままで、いつ終えたかを言わない。
export function activityChangedAt(entry: ActivitySession): string | undefined {
  const { session, programStatus } = entry;
  if (programStatus?.state === "done" && onlyShellsStillRun(session.mainProgramStatus)) return undefined;
  if (programStatus !== null) return programStatus.changedAt;
  if (entry.unread && session.lastNotification !== undefined) return session.lastNotification.occurredAt;
  return session.exited?.at;
}

export type ActivityGroupRows = { group: ActivityGroup; entries: ActivitySession[] };

// groupSessionsByActivity は、行をまとまりに分け、行の無いまとまりは除く。まとまりの中は状態が新しいものを上に
// 置き、時刻の分からない行は、サイドバーの順のまま、時刻の分かる行の下に置く。文が変わっても状態が同じなら
// 時刻は動かないので、作業中のプログラムが文を出すたびに行が動くことは無い。
export function groupSessionsByActivity(entries: readonly ActivitySession[]): ActivityGroupRows[] {
  return activityGroupOrder.flatMap((group) => {
    const members = entries.filter((entry) => activityGroupOf(entry) === group);
    if (members.length === 0) return [];
    return [{ group, entries: members.map((entry, index) => ({ entry, index, at: timeOf(entry) })).sort(newerFirst).map(({ entry }) => entry) }];
  });
}

function timeOf(entry: ActivitySession): number {
  const at = activityChangedAt(entry);
  const parsed = at === undefined ? Number.NaN : Date.parse(at);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function newerFirst(a: { index: number; at: number }, b: { index: number; at: number }): number {
  if (a.at !== b.at) return b.at > a.at ? 1 : -1;
  return a.index - b.index;
}

export type ActivityMessage = { text: string; framed: boolean };

// activityMessage は、行の下に出すプログラムの最新の文である。待っているものと失敗したものは、目立たせるため枠で
// 囲む（framed）。まとまりの見出しと同じことしか言えないとき（文の無い「作業中」「完了」）は出さない。
export function activityMessage(t: Translate, entry: ActivitySession): ActivityMessage | null {
  const group = activityGroupOf(entry);
  const framed = group === "blocked" || group === "failed";
  const text = activityMessageText(t, entry);
  return text === undefined ? null : { text, framed };
}

function activityMessageText(t: Translate, entry: ActivitySession): string | undefined {
  const { session, programStatus } = entry;
  if (programStatus !== null) {
    const said = programStatus.message ?? programStatus.title;
    // 待っているものは、何を待っているか（許可、回答、認証）も言う。
    if (programStatus.state === "blocked") return programStatus.kind === undefined && said === undefined ? undefined : programStatusText(t, programStatus);
    return said;
  }
  if (entry.unread && session.lastNotification !== undefined) return notificationText(t, session.lastNotification);
  if (!sessionShowsDestination(session)) return sessionRowStatusText(t, session, terminalDisplayTitle(session));
  const progress = rowProgramProgress(session);
  return progress === null ? undefined : programProgressText(t, progress);
}

// activityRowKey は、行を見分ける名前である。セッションの id は sshc エンジンの中でだけ一意なので、エンジンも含める。
export function activityRowKey(entry: { runTarget: string | null; session: Pick<TerminalSession, "id"> }): string {
  return `${entry.runTarget ?? ""}\n${entry.session.id}`;
}
