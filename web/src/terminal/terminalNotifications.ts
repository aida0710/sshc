import type { components } from "../api/schema";
import { runTargetName } from "../api/runTargetNames";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { programStatusText } from "./programStatus";
import { onlyShellsStillRun } from "./settledProgramStatus";
import { terminalDisplayTitle } from "./terminalPresentation";

// What the engine recorded on the session: a program inside the terminal asked
// for a desktop notification through OSC 9, OSC 99 or OSC 777, or a long
// command the shell reported through OSC 133 finished. The browser decides how
// to surface it.
type RecordedNotification = components["schemas"]["TerminalNotification"];

// TerminalNotification is what a desktop notification shows.
export type TerminalNotification = {
  title: string;
  body: string;
};

// NotifiedSession は、通知にするセッションと、それが動いているエンジンである。runTarget の null はこのマシン。
export type NotifiedSession = { runTarget: string | null; session: TerminalSession };

export type UnreadSessions = ReadonlySet<string>;

// nextTerminalNotification returns the notification to surface for a session
// whose notificationVersion moved past what this browser had already seen.
// The first observation of a session is history, never a new event.
export function nextTerminalNotification(
  t: Translate,
  notified: NotifiedSession,
  previousVersion: number | undefined,
): TerminalNotification | null {
  const { session } = notified;
  if (previousVersion === undefined || (session.notificationVersion ?? 0) <= previousVersion) return null;
  const last = session.lastNotification;
  if (last === undefined) return null;
  return { title: notificationSubject(notified), body: notificationText(t, last) };
}

// blockedProgramNotification is what a notification says about a program waiting
// for the person (OSC 7501), or null when the session's program does not wait.
// 従うのは、通知が従う状態（mainProgramStatus）である。sshc エンジンは、サブエージェントのような子の記録が待つと、
// それもこの状態に入れる。子の記録の作業中・完了・失敗は入れないので、一覧の行の印だけが伝える。
export function blockedProgramNotification(t: Translate, notified: NotifiedSession): TerminalNotification | null {
  const status = notified.session.mainProgramStatus;
  if (status?.state !== "blocked") return null;
  return { title: notificationSubject(notified), body: programStatusText(t, { ...status, state: "blocked" }) };
}

// connectionSeparator は、リモートセッションの名前と、そこから接続した先の名前のあいだに置く。
const connectionSeparator = " › ";

// The connection alias leads the heading because it is the only part the
// server cannot choose: the pane title follows the program's OSC title, so a
// hostile server could otherwise word the whole notification like sshc's own.
// The pane title still follows so several agents on one host stay apart, and
// the program's own title becomes the first line of the body.
// リモートセッションのセッションでは、このマシンの接続名（リモートセッションの名前）を先に置く。リモートのエンジンが
// 答える接続名も、このマシンから見れば相手が決めた文字だからである。Android のアプリの BlockedProgramWatcher.headingOf
// と同じ形にする。
function notificationSubject({ runTarget, session }: NotifiedSession): string {
  const displayTitle = terminalDisplayTitle(session);
  const connections = [runTarget === null ? null : runTargetName(runTarget), session.kind === "ssh" ? session.alias : undefined].filter((name) => typeof name === "string");
  if (connections.length === 0) return displayTitle;
  const connection = connections.join(connectionSeparator);
  return connections.at(-1) === displayTitle ? connection : `${connection}（${displayTitle}）`;
}

// ProgramStateSeen は、通知が従う状態（親の記録と、待っている子の記録）を、前に見たときのまま持つ。null は記録が
// 無かったこと。
export type ProgramStateSeen = NonNullable<TerminalSession["mainProgramStatus"]>["state"] | null;

// mainProgramState は、セッションの、通知が従うプログラムの今の状態である。シェルだけを残した Claude Code は、依頼を
// 終えたものとする。次の依頼に取り組み始めたときに、出ている通知を取り下げるためである。
export function mainProgramState(session: TerminalSession): ProgramStateSeen {
  if (onlyShellsStillRun(session.mainProgramStatus)) return "done";
  return session.mainProgramStatus?.state ?? null;
}

// programMovedOn は、通知が従うプログラムが、前に見たときから作業を始め直したかである。知らせた待ちや完了はもう
// 古いので、出ている通知を取り下げる。作業中のまま報告し直しただけ（文や進み具合の更新）では取り下げない。最初に
// 見たセッション（previous が undefined）は、これまでのことなので数えない。
export function programMovedOn(previous: ProgramStateSeen | undefined, session: TerminalSession): boolean {
  return previous !== undefined && previous !== "working" && mainProgramState(session) === "working";
}

// notificationText is what a terminal notification says: how a long command
// ended, or the program's title and body on two lines, whichever it sent, or a
// fallback when it sent neither. The desktop notification and the sidebar's
// unread line both show it.
export function notificationText(t: Translate, notification: RecordedNotification): string {
  const command = notification.finishedCommand;
  if (command !== undefined) {
    const seconds = String(command.seconds);
    // A shell that reports no exit code is not taken to have failed.
    return command.exitCode === undefined || command.exitCode === 0
      ? t("terminal.longCommandCompleted", { seconds })
      : t("terminal.longCommandFailed", { seconds, code: String(command.exitCode) });
  }
  return notification.title !== "" && notification.body !== ""
    ? `${notification.title}\n${notification.body}`
    : notification.title || notification.body || t("terminal.notificationFallback");
}
