import { useCallback } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNoticeLayer } from "../ui/FloatNoticeLayer";
import { noticePosition } from "../ui/noticePositionPrototype";
import { UndoNoticeCard } from "../ui/UndoNoticeCard";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { MergedClosedSessionsToast } from "./MergedClosedSessionsToast";
import { noticeUndoUntil, type ClosedSessionsNotice } from "./closedSessions";

// ClosedSessionToasts は、閉じる操作ごとに、閉じたことと［取り消す］を知らせで出す。確かめてから閉じたときも出す。
// 「すべて閉じる」は1つの知らせで件数を出す。続けて閉じたものは閉じた順に並べ、どれもエンジンが戻せるあいだだけ
// 出す（前の知らせを置き換えると、先に閉じたものを戻せなくなる）。知らせ1つの形は UndoNoticeCard。
export function ClosedSessionToasts({ notices, onUndo, onDismiss }: {
  notices: readonly ClosedSessionsNotice[];
  onUndo: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  const phone = useMediaQuery(mobileViewportQuery);
  if (phone && noticePosition === "merged") return <MergedClosedSessionsToast notices={notices} onUndo={onUndo} onDismiss={onDismiss} />;
  return (
    <FloatNoticeLayer>{notices.length === 0 ? null : (
      <>
        {notices.map((notice) => (
          <ClosedSessionToastCard key={notice.id} notice={notice} onUndo={onUndo} onDismiss={onDismiss} />
        ))}
      </>
    )}</FloatNoticeLayer>
  );
}

function ClosedSessionToastCard({ notice, onUndo, onDismiss }: {
  notice: ClosedSessionsNotice;
  onUndo: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  const t = useTranslate();
  const dismiss = useCallback(() => onDismiss(notice.id), [notice.id, onDismiss]);
  // 1つ閉じたなら名前、まとめて閉じたなら件数を出す。
  const [only] = notice.sessions;
  const closed = only === undefined || notice.sessions.length > 1
    ? t("terminal.closedAllNotice", { count: String(notice.sessions.length) })
    : t("terminal.closedNotice", { title: only.title });
  // 出すのは、エンジンが戻せるあいだだけにする。エンジンの答えの残りの秒数から求めるので、リモートセッションで
  // 画面とエンジンのプリセットが違っても、押せるのに消えたり、消えるまで押せなくなったりしない。
  return (
    <UndoNoticeCard
      undoUntil={noticeUndoUntil(notice)}
      onUndo={() => onUndo(notice.id)}
      onDismiss={dismiss}
      marker={{ "data-closed-session-toast": notice.id }}
    >
      {closed}
    </UndoNoticeCard>
  );
}
