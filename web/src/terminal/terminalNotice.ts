import type { TerminalSession } from "../api/terminalSessions";
import { offlineCoverFor } from "./offlineCover";
import { exitedAbnormally } from "./sessionStatus";
import type { StreamLink } from "./streamLink";

// TerminalNotice is a state of a session shown in a card over the terminal as well as in the strip above it, for a
// state the person is likely to act on. key names the occurrence, so a card hidden by the person stays hidden until
// the state happens again.
export type TerminalNotice =
  | { kind: "host-key"; key: string }
  | { kind: "ended"; key: string }
  | { kind: "password-save"; key: string }
  | { kind: "resume-program"; key: string }
  | { kind: "notification-permission"; key: string };

// terminalNoticeFor は、セッションに出すカードを選ぶ。無ければ null。正常な終了（ユーザーが exit と打った）は、帯だけが
// 言う。覆ったターミナル（offlineCoverFor）にはカードを出さない。カードの場所には知らせがあり、カードが尋ねることは、
// ターミナルが戻るまで待てる。asksNotificationPermission（アプリに今尋ねる理由がある。
// useNotificationPermissionNotice）は最後に見る。セッションの問題を先に言う。
export function terminalNoticeFor(session: TerminalSession, link: StreamLink, asksNotificationPermission = false): TerminalNotice | null {
  if (session.state === "exited" && session.exited !== undefined) {
    if (session.problem === "" && !exitedAbnormally(session)) return null;
    // Not exited.at: the stream reports the end before the list says when, and a new key would be a new card, which
    // takes the focus again. Reconnecting by hand starts the session anew, so its next end is a new occurrence.
    return { kind: "ended", key: `${noticeKeyPrefix(session.id)}ended:${session.startedAt}` };
  }
  const question = session.hostKeyQuestion;
  if (question !== undefined && (session.state === "connecting" || session.state === "reconnecting")) {
    return { kind: "host-key", key: `${noticeKeyPrefix(session.id)}host-key:${question.fingerprint}` };
  }
  if (offlineCoverFor(session, link) !== null) return null;
  if (session.passwordSaveQuestion === true) return { kind: "password-save", key: `${noticeKeyPrefix(session.id)}password-save` };
  if (session.resume !== undefined) return { kind: "resume-program", key: `${noticeKeyPrefix(session.id)}resume:${session.resume.command}` };
  if (asksNotificationPermission) return { kind: "notification-permission", key: `${noticeKeyPrefix(session.id)}notification-permission` };
  return null;
}

// noticeKeyPrefix starts the key of every notice of a session, so forgetting the notices of one session can find them.
export function noticeKeyPrefix(sessionId: string): string {
  return `${sessionId}\n`;
}
