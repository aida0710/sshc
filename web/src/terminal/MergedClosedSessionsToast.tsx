import { useEffect, useMemo } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNotice } from "../ui/FloatNotice";
import { FloatNoticeAction } from "../ui/FloatNoticeAction";
import { FloatNoticeLayer } from "../ui/FloatNoticeLayer";
import { noticeUndoUntil, type ClosedSessionsNotice } from "./closedSessions";

type NoticeHandlers = { onUndo: (id: string) => void; onDismiss: (id: string) => void };

// MergedClosedSessionsToast は、試作の案C。続けて閉じたセッションを1件の通知にまとめ、［すべて取り消す］で全部を戻す。
// 1つだけ閉じているときは、今と同じく名前を出す。
export function MergedClosedSessionsToast({ notices, onUndo, onDismiss }: { notices: readonly ClosedSessionsNotice[] } & NoticeHandlers) {
  return (
    <FloatNoticeLayer>
      {notices.length === 0 ? null : <MergedCard notices={notices} onUndo={onUndo} onDismiss={onDismiss} />}
    </FloatNoticeLayer>
  );
}

function MergedCard({ notices, onUndo, onDismiss }: { notices: readonly ClosedSessionsNotice[] } & NoticeHandlers) {
  const t = useTranslate();
  const newestId = notices.at(-1)?.id ?? "";
  // 閉じ足すたびに帯を最初から描く。通知は、いちばんあとに閉じたものを戻せるあいだ出す。
  const shownAt = useMemo(() => ({ newestId, at: Date.now() }).at, [newestId]);
  const undoUntil = Math.max(...notices.map(noticeUndoUntil));

  // 先に戻せなくなったセッションは、件数から外す。残すと、［すべて取り消す］で戻せないものが混ざる。
  useEffect(() => {
    const timers = notices.map((notice) => window.setTimeout(() => onDismiss(notice.id), Math.max(0, noticeUndoUntil(notice) - Date.now())));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [notices, onDismiss]);

  const sessions = notices.flatMap((notice) => notice.sessions);
  const [only] = sessions;
  const single = sessions.length === 1 && only !== undefined;
  return (
    <FloatNotice
      marker={{ "data-closed-session-toast": "merged" }}
      visibleMs={undoUntil - shownAt}
      countsWhileHeld
      turn={newestId}
      onDismiss={() => notices.forEach((notice) => onDismiss(notice.id))}
      closeButton
      actions={(
        <FloatNoticeAction onClick={() => notices.forEach((notice) => onUndo(notice.id))}>
          {t(single ? "floatNotice.undo" : "terminal.undoCloseAll")}
        </FloatNoticeAction>
      )}
    >
      {single ? t("terminal.closedNotice", { title: only.title }) : t("terminal.closedMergedNotice", { count: String(sessions.length) })}
    </FloatNotice>
  );
}
