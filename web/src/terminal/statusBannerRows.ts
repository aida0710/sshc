import type { TerminalSession } from "../api/terminalSessions";
import { offlineCoverFor } from "./offlineCover";
import type { StreamLink } from "./streamLink";
import type { TerminalNotice } from "./terminalNotice";

// StatusBannerRow is one row of the strip of notices about a session (TerminalStatusBanners).
export type StatusBannerRow =
  // A message from the view itself, such as a refused clipboard write.
  | "view-problem"
  | "host-key"
  | "reconnecting"
  // Why the connection is in trouble while the session still runs.
  | "connection-problem"
  // A program that ran in the lost shell can be started again in the new one.
  | "resume-program";

// NoticeSeverity は、スマホの知らせのボタンの色である。接続に問題があれば danger、sshcエンジンが対処しているあいだと
// 問いが待っているあいだは notice。
export type NoticeSeverity = "danger" | "notice";

type SessionNotices = {
  session: TerminalSession;
  problem: string;
  link: StreamLink;
  // answersHostKey is whether the view can answer the host key question from a button.
  answersHostKey: boolean;
};

// statusBannerRows は、セッションについて帯が出す行を、出す順に返す。行は、言うことがあるあいだだけ出す。1つのことは
// 1度だけ言う。覆ったターミナルの知らせ（offlineCoverFor）が言うこと（再接続を待っている、切断された、終了した、
// sshcエンジンにもう無い、［再接続］が断られた）には、行は無い。
export function statusBannerRows({ session, problem, link, answersHostKey }: SessionNotices): StatusBannerRow[] {
  const rows: StatusBannerRow[] = [];
  if (problem !== "") rows.push("view-problem");
  if (hostKeyQuestionOf(session) !== undefined && answersHostKey) rows.push("host-key");
  const covered = offlineCoverFor(session, link) !== null;
  // ターミナルに打つ答えを待っている再接続は、ターミナルを読めるままにするので、帯が言う。
  if (session.state === "reconnecting" && !covered) rows.push("reconnecting");
  if (session.problem !== "" && session.exited === undefined) rows.push("connection-problem");
  if (session.resume !== undefined) rows.push("resume-program");
  return rows;
}

// rowsSaidByCard is which rows of the strip say the same as the card of a notice (TerminalNoticeCard), with the same
// action.
export function rowsSaidByCard(kind: TerminalNotice["kind"]): readonly StatusBannerRow[] {
  switch (kind) {
    case "host-key":
      return ["host-key"];
    case "resume-program":
      return ["resume-program"];
    case "password-save":
    case "notification-permission":
      return [];
  }
}

// hostKeyQuestionOf is the host key question a connecting session waits on, if any.
export function hostKeyQuestionOf(session: TerminalSession): TerminalSession["hostKeyQuestion"] {
  return session.state === "connecting" || session.state === "reconnecting" ? session.hostKeyQuestion : undefined;
}

// noticeSeverity is the severity of the rows shown, or null when there are none.
export function noticeSeverity(rows: readonly StatusBannerRow[]): NoticeSeverity | null {
  if (rows.length === 0) return null;
  return rows.includes("connection-problem") ? "danger" : "notice";
}
