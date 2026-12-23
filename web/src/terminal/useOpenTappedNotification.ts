import { useEffect, useState } from "react";
import { subscribeAndroidNotificationOpened } from "../android/native";
import { sessionOfNotificationTag } from "./notificationTags";
import type { OpenNotifiedSession } from "./sessionNotificationAnnouncement";
import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";

// useOpenTappedNotification は、押された Android の通知のセッションを開く。閉じていたアプリや、読み込み直した画面を通知から
// 開いたときは、ロックを解除してリモートセッションの一覧を読み終える（ready）まで待つ。
export function useOpenTappedNotification({ ready, openNotifiedSession }: { ready: boolean; openNotifiedSession: OpenNotifiedSession }): void {
  const [tapped, setTapped] = useState<SessionOnRunTarget | null>(null);

  useEffect(() => subscribeAndroidNotificationOpened((tag) => setTapped(sessionOfNotificationTag(tag))), []);

  useEffect(() => {
    if (tapped === null || !ready) return;
    setTapped(null);
    openNotifiedSession(tapped);
  }, [tapped, ready, openNotifiedSession]);
}
