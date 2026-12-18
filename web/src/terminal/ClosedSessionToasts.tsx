import { useCallback, useEffect } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNoticeLayer, floatNoticeAction, type FloatNoticePlacement } from "../ui/FloatNoticeLayer";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
import { useNoticeHold } from "../ui/useNoticeHold";
import { noticeUndoUntil, type ClosedSessionsNotice } from "./closedSessions";

// titleMarker は、訳文の中の名前の位置を見つけるための印である。名前の前後の語は言語で違うので、名前に印を入れて
// 訳し、その前後で分ける。
const titleMarker = "\u0000";

// ClosedSessionToasts は、閉じる操作ごとに、閉じたことと［取り消す］を知らせで出す。確かめてから閉じたときも出す。
// 「すべて閉じる」は1つの知らせで件数を出す。続けて閉じたものは閉じた順に並べ、どれもエンジンが戻せるあいだだけ
// 出す（前の知らせを置き換えると、先に閉じたものを戻せなくなる）。置く場所と並べ方は FloatNoticeLayer が決める
// （ほかの短い知らせと同じ積み方）。指やポインタを載せているあいだと、中のボタンにフォーカスがあるあいだは消さない。
// 出入りの動きは index.css の .sshc-float-notice。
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
  const t = useTranslate();
  const { holding, handlers } = useNoticeHold();
  const dismiss = useCallback(() => onDismiss(notice.id), [notice.id, onDismiss]);
  const undoUntil = noticeUndoUntil(notice);
  // 出すのは、エンジンが戻せるあいだだけにする。エンジンの答えの残りの秒数から求めるので、リモートセッションで
  // 画面とエンジンのプリセットが違っても、押せるのに消えたり、消えるまで押せなくなったりしない。
  useEffect(() => {
    if (holding) return;
    const timer = window.setTimeout(dismiss, Math.max(0, undoUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [dismiss, holding, undoUntil]);
  return (
    <div
      data-closed-session-toast={notice.id}
      data-placement={placement}
      className="sshc-float-notice pointer-events-auto flex max-w-[min(28rem,100%)] items-center gap-1 rounded-md border border-line bg-toolbar/95 py-1 pl-3 pr-1 text-xs text-ink shadow-float backdrop-blur"
      {...handlers}
    >
      <ClosedSessionsText notice={notice} />
      <button data-press-shrink="" type="button" onClick={() => onUndo(notice.id)} className={floatNoticeAction}>
        {t("terminal.undoClose")}
      </button>
      <IconButton label={t("terminal.closedNoticeDismiss")} size="compact" onClick={dismiss}>
        <Icon name="close" className="size-3" />
      </IconButton>
    </div>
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
