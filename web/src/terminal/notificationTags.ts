import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";

// Tags name the session a notification is about, so that a newer notification
// for the same session replaces the older one, and so that a tapped Android
// notification can still find its session after the page reloaded. The Android
// app gives a program waiting for the person the same tag (TerminalNotifications.java).
const notificationTagPrefix = "sshc-terminal-";
// セッションの id は sshc エンジンの中でだけ一意なので、リモートセッションのセッションには、その接続名も付ける。接続名と
// id は @ を含まない（aliasPattern）。
const runTargetSeparator = "@";

// プログラムが求めた通知（OSC 9・99・777）、長いコマンドの終わり（OSC 133）、ユーザーを待っているプログラム（OSC 7501）の
// 通知に使う。
export function terminalNotificationTag({ runTarget, sessionId }: SessionOnRunTarget): string {
  const session = `${notificationTagPrefix}${sessionId}`;
  return runTarget === null ? session : `${session}${runTargetSeparator}${runTarget}`;
}

// The session a terminal notification tag names, or null for any other tag.
export function sessionOfNotificationTag(tag: string): SessionOnRunTarget | null {
  if (!tag.startsWith(notificationTagPrefix)) return null;
  const [sessionId = "", runTarget = null] = tag.slice(notificationTagPrefix.length).split(runTargetSeparator);
  return sessionId === "" ? null : { runTarget, sessionId };
}
