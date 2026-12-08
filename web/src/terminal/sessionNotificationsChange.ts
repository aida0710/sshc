import type { TerminalSession, TerminalSessionNotificationsChange } from "../api/terminalSessions";

// withNotificationsChange は、エンジンが答える前に、変えた扱いを一覧の行に当てる。エンジンは偽を省いて返すので、
// 同じ形にする。
export function withNotificationsChange(session: TerminalSession, change: TerminalSessionNotificationsChange): TerminalSession {
  const changed = { ...session };
  if (change.muted !== undefined) {
    if (change.muted) changed.muted = true;
    else delete changed.muted;
  }
  if (change.unread !== undefined) {
    if (change.unread) changed.markedUnread = true;
    else delete changed.markedUnread;
  }
  return changed;
}
