import type { TerminalSession } from "../api/terminalSessions";
import { offlineCoverFor } from "./offlineCover";
import type { StreamLink } from "./streamLink";

// TerminalNotice is a state of a session shown in a card over the terminal as well as in the strip above it, for a
// state the person is likely to act on. key names the occurrence, so a card hidden by the person stays hidden until
// the state happens again.
export type TerminalNotice =
  | { kind: "host-key"; key: string }
  | { kind: "password-save"; key: string }
  | { kind: "resume-program"; key: string }
  | { kind: "notification-permission"; key: string };

// terminalNoticeFor は、セッションに出すカードを選ぶ。無ければ null。覆ったターミナル（offlineCoverFor。終わった
// セッションも含む）にはカードを出さない。理由と操作は、覆う知らせ（TerminalOfflineNotice）が1つで言い、カードが
// 尋ねることは、ターミナルが戻るまで待てる。asksNotificationPermission（アプリに今尋ねる理由がある。
// useNotificationPermissionNotice）は最後に見る。セッションの問題を先に言う。
export function terminalNoticeFor(session: TerminalSession, link: StreamLink, asksNotificationPermission = false): TerminalNotice | null {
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
