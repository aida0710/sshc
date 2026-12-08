import type { Translate } from "../i18n/context";
import { programProgressName, rowProgramProgress, type ProgramProgress } from "./programProgress";
import { programStateLabel, programStatusTone } from "./programStatus";
import type { ActivitySession } from "./sessionActivity";
import { sessionShowsDestination, sessionStatusText, sessionStatusTone } from "./sessionStatus";
import { notificationText } from "./terminalNotifications";
import { terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";

// サイドバーのセッションの行にポインターを置くと出るカード（SessionHoverCard）に、何を書くかを決める。行は1行に
// 切り詰めて出すので、カードでは切らずに全部出す。

export type HoverCardText = { text: string; tone: string };

// HoverCardProgram は、セッションの中のプログラムが OSC 7501 で言っていることである。
export type HoverCardProgram = {
  // name は、プログラムの名前（claude、cargo など）。言っていなければ null。
  name: string | null;
  state: HoverCardText;
  // title と message は、プログラムが決めた文。message は切らずに全部出す。
  title: string | null;
  message: string | null;
};

// HoverCardProgress は、進み具合の棒である。percent が null なら、どこまでか分からない作業として流れる光で出す。
export type HoverCardProgress = { label: string; percent: number | null; tone: string };

export type SessionHoverCardContent = {
  title: string;
  // place は、接続名とワークスペース（ほかのリモートセッションのセッションなら、その接続名も）。
  place: string;
  workingDirectory: string | null;
  // status は、つながっていないときの状態の文（再接続中、接続が切れた理由、終了コード）。
  status: HoverCardText | null;
  program: HoverCardProgram | null;
  // notification は、まだ見ていない通知（OSC 9・99・777、長いコマンドの終わり）。
  notification: string | null;
  progress: HoverCardProgress | null;
};

const progressTones: Record<ProgramProgress["state"], string> = {
  normal: "text-accent",
  indeterminate: "text-accent",
  error: "text-danger",
  paused: "text-notice-ink",
};

export function sessionHoverCardContent(t: Translate, entry: ActivitySession): SessionHoverCardContent {
  const { session } = entry;
  const connected = sessionShowsDestination(session);
  return {
    title: terminalDisplayTitle(session),
    place: hoverCardPlace(t, entry),
    workingDirectory: session.workingDirectory ?? null,
    status: connected ? null : { text: sessionStatusText(t, session), tone: sessionStatusTone(session) },
    program: connected ? hoverCardProgram(t, entry) : null,
    notification: entry.unread && session.lastNotification !== undefined ? notificationText(t, session.lastNotification) : null,
    progress: connected ? hoverCardProgress(t, entry) : null,
  };
}

// hoverCardPlace は、接続名・ワークスペース・リモートセッションを並べる。ローカルシェルの接続名はリモートセッションの
// 接続名と同じなので、同じ名前は2度書かない。
function hoverCardPlace(t: Translate, entry: ActivitySession): string {
  const parts = [terminalSubtitle(entry.session, t, entry.runTarget), entry.workspaceName, entry.runTarget ?? ""];
  return parts.filter((part, index) => part !== "" && parts.indexOf(part) === index).join(" · ");
}

function hoverCardProgram(t: Translate, entry: ActivitySession): HoverCardProgram | null {
  const status = entry.session.programStatus;
  if (status === undefined) return null;
  return {
    name: status.app ?? null,
    state: { text: programStateLabel(t, status), tone: programStatusTone(status) },
    title: status.title ?? null,
    message: status.message ?? null,
  };
}

// hoverCardProgress は、プログラムが OSC 9;4 で言う進み具合を先に使い、無ければ OSC 7501 の作業中・入力待ちの
// 進み具合の数を使う。どちらも言っていなければ棒は出さない。作業中であることは、状態の文が言う。
function hoverCardProgress(t: Translate, entry: ActivitySession): HoverCardProgress | null {
  const reported = rowProgramProgress(entry.session);
  if (reported !== null) {
    return {
      label: programProgressName(t, reported),
      percent: reported.state === "indeterminate" ? null : reported.percent,
      tone: progressTones[reported.state],
    };
  }
  const percent = entry.session.programStatus?.progress;
  if (percent === undefined) return null;
  return { label: t("terminal.programProgress"), percent, tone: progressTones.normal };
}
