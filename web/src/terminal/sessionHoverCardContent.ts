import type { ProgramStatusRecord } from "../api/terminalProgramStatuses";
import type { Translate } from "../i18n/context";
import { programProgressName, rowProgramProgress, type ProgramProgress } from "./programProgress";
import { programName, programStateLabel, programStatusTone, type ProgramStatus } from "./programStatus";
import type { ActivitySession } from "./sessionActivity";
import { sessionShowsDestination, sessionStatusText, sessionStatusTone } from "./sessionStatus";
import { numberedTitle } from "./sessionNumbers";
import { notificationText } from "./terminalNotifications";
import { sessionNameFont, terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";
import { settledProgramStatus } from "./settledProgramStatus";

// サイドバーのセッションの行にポインターを置くと出るカード（SessionHoverCard）に、何を書くかを決める。行は1行に
// 切り詰めて出すので、カードでは切らずに全部出す。

export type HoverCardText = { text: string; tone: string };

// HoverCardProgram は、セッションの中のプログラムが OSC 7501 で言っていることである。
export type HoverCardProgram = {
  // name は、プログラムの名前（Claude Code、cargo など。programName で製品の名前にする）。言っていなければ null。
  name: string | null;
  state: HoverCardText;
  // title と message は、プログラムが決めた文。message は切らずに全部出す。
  title: string | null;
  message: string | null;
  // conversationId は、Claude Code の会話の番号（Claude Code の言うセッション ID）。カードからコピーできる。Claude
  // Code でないプログラムと、sshc エンジンがまだ番号を見つけていないあいだは null。
  conversationId: string | null;
};

// HoverCardProgress は、進み具合の棒である。percent が null なら、どこまでか分からない作業として流れる光で出す。
export type HoverCardProgress = { label: string; percent: number | null; tone: string };

// HoverCardChild は、プログラムの中の子（サブエージェントなど。OSC 7501 の id にスラッシュのある記録）である。
export type HoverCardChild = {
  id: string;
  // name は、子の記録の title か、無ければ id の最後の区切り。名前（app）は親から受け継ぐので、子を見分けない。
  name: string;
  state: HoverCardText;
  message: string | null;
  // progress は、作業中・入力待ちの子の進み具合の数。言っていなければ null。
  progress: number | null;
};

export type SessionHoverCardContent = {
  // title は、セッションの名前。名前と接続先が同じセッションの番号も入る。
  title: string;
  titleFont: string;
  // place は、接続名とワークスペース（ほかのリモートセッションのセッションなら、その接続名も）。
  place: string;
  // workingDirectory は、sshc エンジンが画面に出すと決めた作業フォルダ（presentation.directory）。ホームの下は、
  // セッションの名前と同じく ~ で始まる。
  workingDirectory: string | null;
  // status は、つながっていないときの状態の文（再接続中、接続が切れた理由、終了コード）。
  status: HoverCardText | null;
  program: HoverCardProgram | null;
  // notification は、まだ見ていない通知（OSC 9・99・777、長いコマンドの終わり）。
  notification: string | null;
  progress: HoverCardProgress | null;
  children: HoverCardChild[];
};

const progressTones: Record<ProgramProgress["state"], string> = {
  normal: "text-accent",
  indeterminate: "text-accent",
  error: "text-danger",
  paused: "text-notice-ink",
};

// sessionHoverCardContent は、カードに書くことを決める。records は、セッションの OSC 7501 の記録のすべて（読めて
// いなければ空）で、ここからプログラムそのものの記録と子の記録を取る。conversationId は、読めた Claude Code の
// 会話の番号（読めていなければ null）。sessionNumber は、名前と接続先が同じセッションを見分ける番号（sessionNumbers）。
export function sessionHoverCardContent({ t, entry, sessionNumber, records, conversationId }: {
  t: Translate;
  entry: ActivitySession;
  sessionNumber: number | undefined;
  records: readonly ProgramStatusRecord[];
  conversationId: string | null;
}): SessionHoverCardContent {
  const { session } = entry;
  const connected = sessionShowsDestination(session);
  // シェルだけを残した Claude Code は、行と同じく、依頼を終えた・止めたことを書く。
  const settled = settledProgramStatus(session);
  const program = settled === session.programStatus ? programRecordOf(settled, records) : settled;
  return {
    title: numberedTitle(terminalDisplayTitle(session), sessionNumber),
    titleFont: sessionNameFont(session),
    place: hoverCardPlace(t, entry),
    workingDirectory: session.presentation?.directory ?? null,
    status: connected ? null : { text: sessionStatusText(t, session), tone: sessionStatusTone(session) },
    program: connected && program !== undefined ? { ...hoverCardProgram(t, program), conversationId } : null,
    notification: entry.unread && session.lastNotification !== undefined ? notificationText(t, session.lastNotification) : null,
    progress: connected ? hoverCardProgress({ t, entry, program }) : null,
    children: connected ? records.filter((record) => record.id.includes("/")).map((record) => hoverCardChild(t, record)) : [],
  };
}

function hoverCardChild(t: Translate, { id, status }: ProgramStatusRecord): HoverCardChild {
  return {
    id,
    name: status.title ?? id.slice(id.lastIndexOf("/") + 1),
    state: { text: programStateLabel(t, status), tone: programStatusTone(status) },
    message: status.message ?? null,
    progress: status.progress ?? null,
  };
}

// hoverCardPlace は、接続名・ワークスペース・リモートセッションを並べる。ローカルシェルの接続名はリモートセッションの
// 接続名と同じなので、同じ名前は2度書かない。
function hoverCardPlace(t: Translate, entry: ActivitySession): string {
  const parts = [terminalSubtitle(entry.session, t, entry.runTarget), entry.workspaceName, entry.runTarget ?? ""];
  return parts.filter((part, index) => part !== "" && parts.indexOf(part) === index).join(" · ");
}

// 記録の急ぎの順。sshc エンジンがセッションの一覧に出す記録を選ぶ順（programStatusUrgency）と同じにする。
const urgency: Record<ProgramStatus["state"], number> = { idle: 0, done: 1, working: 2, error: 3, blocked: 4 };

// programRecordOf は、カードの上に出すプログラムそのものの記録である。セッションの一覧の記録（summary）は、子の
// 記録のこともあるので、記録を読めたときは、子でない記録（id にスラッシュの無いもの）から、エンジンと同じ順で
// いちばん急ぎのものを選ぶ。子の記録は、その下に並べる。
function programRecordOf(summary: ProgramStatus | undefined, records: readonly ProgramStatusRecord[]): ProgramStatus | undefined {
  const programs = records.filter((record) => !record.id.includes("/")).map((record) => record.status);
  if (programs.length === 0) return summary;
  return programs.reduce((chosen, status) => {
    const difference = urgency[status.state] - urgency[chosen.state];
    return difference > 0 || difference === 0 && status.version > chosen.version ? status : chosen;
  });
}

function hoverCardProgram(t: Translate, status: ProgramStatus): Omit<HoverCardProgram, "conversationId"> {
  return {
    name: status.app === undefined ? null : programName(status.app),
    state: { text: programStateLabel(t, status), tone: programStatusTone(status) },
    title: status.title ?? null,
    message: status.message ?? null,
  };
}

// hoverCardProgress は、プログラムが OSC 9;4 で言う進み具合を先に使い、無ければ OSC 7501 の作業中・入力待ちの
// 進み具合の数を使う。どちらも言っていなければ棒は出さない。作業中であることは、状態の文が言う。
function hoverCardProgress({ t, entry, program }: { t: Translate; entry: ActivitySession; program: ProgramStatus | undefined }): HoverCardProgress | null {
  const reported = rowProgramProgress(entry.session);
  if (reported !== null) {
    return {
      label: programProgressName(t, reported),
      percent: reported.state === "indeterminate" ? null : reported.percent,
      tone: progressTones[reported.state],
    };
  }
  const percent = program?.progress;
  if (percent === undefined) return null;
  return { label: t("terminal.programProgress"), percent, tone: progressTones.normal };
}
