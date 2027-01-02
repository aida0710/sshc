import { runTargetName, runTargetNames, runTargetOfName } from "../api/runTargetNames";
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
//
// 接続名は今のものを使う。ほかのタブと、Android のアプリが付ける tag にそろえるためである。
export function terminalNotificationTag({ runTarget, sessionId }: SessionOnRunTarget): string {
  return tagOf(sessionId, runTarget === null ? null : runTargetName(runTarget));
}

// terminalNotificationTags は、セッションの通知に付いていることがある tag を、今のものを先頭にしてすべて返す。接続名を
// 変える前に出した通知には、前の接続名が付いている。
export function terminalNotificationTags({ runTarget, sessionId }: SessionOnRunTarget): string[] {
  return runTarget === null ? [tagOf(sessionId, null)] : runTargetNames(runTarget).map((name) => tagOf(sessionId, name));
}

function tagOf(sessionId: string, name: string | null): string {
  const session = `${notificationTagPrefix}${sessionId}`;
  return name === null ? session : `${session}${runTargetSeparator}${name}`;
}

// The session a terminal notification tag names, or null for any other tag.
export function sessionOfNotificationTag(tag: string): SessionOnRunTarget | null {
  if (!tag.startsWith(notificationTagPrefix)) return null;
  const [sessionId = "", name = null] = tag.slice(notificationTagPrefix.length).split(runTargetSeparator);
  return sessionId === "" ? null : { runTarget: name === null ? null : runTargetOfName(name), sessionId };
}
