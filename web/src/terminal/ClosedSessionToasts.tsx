import { useCallback } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNoticeLayer, type FloatNoticePlacement } from "../ui/FloatNoticeLayer";
import { UndoNoticeCard } from "../ui/UndoNoticeCard";
import { noticeUndoUntil, type ClosedSessionsNotice } from "./closedSessions";

// titleMarker は、訳文の中の名前の位置を見つけるための印である。名前の前後の語は言語で違うので、名前に印を入れて
// 訳し、その前後で分ける。
const titleMarker = "\u0000";

// ClosedSessionToasts は、閉じる操作ごとに、閉じたことと［取り消す］を知らせで出す。確かめてから閉じたときも出す。
// 「すべて閉じる」は1つの知らせで件数を出す。続けて閉じたものは閉じた順に並べ、どれもエンジンが戻せるあいだだけ
// 出す（前の知らせを置き換えると、先に閉じたものを戻せなくなる）。知らせ1つの形は UndoNoticeCard。
export function ClosedSessionToasts({ notices, onUndo, onDismiss }: {
  notices: readonly ClosedSessionsNotice[];
  onUndo: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  return (
    <FloatNoticeLayer notice={(placement) => (notices.length === 0 ? null : (
      <>
        {notices.map((notice) => (
          <ClosedSessionToastCard key={notice.id} notice={notice} placement={placement} onUndo={onUndo} onDismiss={onDismiss} />
        ))}
      </>
    ))} />
  );
}

function ClosedSessionToastCard({ notice, placement, onUndo, onDismiss }: {
  notice: ClosedSessionsNotice;
  placement: FloatNoticePlacement;
  onUndo: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  const dismiss = useCallback(() => onDismiss(notice.id), [notice.id, onDismiss]);
  // 出すのは、エンジンが戻せるあいだだけにする。エンジンの答えの残りの秒数から求めるので、リモートセッションで
  // 画面とエンジンのプリセットが違っても、押せるのに消えたり、消えるまで押せなくなったりしない。
  return (
    <UndoNoticeCard
      placement={placement}
      undoUntil={noticeUndoUntil(notice)}
      onUndo={() => onUndo(notice.id)}
      onDismiss={dismiss}
      marker={{ "data-closed-session-toast": notice.id }}
    >
      <ClosedSessionsText notice={notice} />
    </UndoNoticeCard>
  );
}

// ClosedSessionsText は、何を閉じたかの文である。1つなら名前、まとめて閉じたなら件数を出す。
function ClosedSessionsText({ notice }: { notice: ClosedSessionsNotice }) {
  const t = useTranslate();
  const [only] = notice.sessions;
  if (only === undefined || notice.sessions.length > 1) {
    return <span className="min-w-0 truncate pr-2">{t("terminal.closedAllNotice", { count: String(notice.sessions.length) })}</span>;
  }
  // 長い名前だけを「…」で縮め、閉じたと分かる語（「を閉じました」「Closed」）は残す。
  const [beforeTitle = "", afterTitle = ""] = t("terminal.closedNotice", { title: titleMarker }).split(titleMarker);
  return (
    <span title={only.title} className="flex min-w-0 pr-2">
      {beforeTitle === "" ? null : <span className="shrink-0 whitespace-pre">{beforeTitle}</span>}
      <span className="min-w-0 truncate">{only.title}</span>
      {afterTitle === "" ? null : <span className="shrink-0 whitespace-pre">{afterTitle}</span>}
    </span>
  );
}
