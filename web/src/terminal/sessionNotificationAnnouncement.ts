import { closeBrowserNotification, showBrowserNotification } from "../ui/browserNotifications";
import { terminalNotificationTags } from "./notificationTags";
import { playNotificationSound } from "./notificationSound";
import type { TerminalNotification } from "./terminalNotifications";
import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";

// OpenNotifiedSession は、通知を押したときに、そのセッションを開く（useOpenNotifiedSession）。
export type OpenNotifiedSession = (notified: SessionOnRunTarget) => void;

// セッションについての通知。押すと openNotifiedSession でそのセッションを開く。
export type SessionAnnouncement = {
  notified: SessionOnRunTarget;
  notification: TerminalNotification;
  openNotifiedSession: OpenNotifiedSession;
};

// ターミナルのプログラムが求めた通知、長いコマンドの終わり、プログラムがユーザーを待っていることを知らせる。Android では
// 音の無いチャンネルに出るので、どこでも音は設定の「通知音」でこの画面が鳴らす。同じセッションの通知は tag で
// 置き換わり、押された Android の通知も tag からセッションを見つける。
//
// Android のアプリは、プログラムがユーザーを待っていることを自分で知らせるので（BlockedProgramWatcher）、それには使わない。
export function announceSessionNotification({ notified, notification, openNotifiedSession }: SessionAnnouncement): void {
  playNotificationSound();
  const [tag = "", ...formerTags] = terminalNotificationTags(notified);
  // 前の接続名で出したものは、新しい通知に置き換わらずに残るので、取り下げる。
  formerTags.forEach((formerTag) => closeBrowserNotification(formerTag));
  showBrowserNotification({ ...notification, tag, onClick: () => openNotifiedSession(notified) });
}

// セッションの通知を取り下げる。Android では、アプリが出した、プログラムの待ちの通知も取り下げる。
export function closeSessionNotification(notified: SessionOnRunTarget): void {
  for (const tag of terminalNotificationTags(notified)) closeBrowserNotification(tag);
}
