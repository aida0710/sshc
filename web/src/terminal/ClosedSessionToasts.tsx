import { useCallback, useEffect } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNoticeLayer, floatNoticeAction, type FloatNoticePlacement } from "../ui/FloatNoticeLayer";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
import { useNoticeHold } from "../ui/useNoticeHold";
import type { ClosedSession } from "./closedSessions";

// titleMarker は、訳文の中の名前の位置を見つけるための印である。名前の前後の語は言語で違うので、名前に印を入れて
// 訳し、その前後で分ける。
const titleMarker = "\u0000";

// 閉じた知らせを出しておく長さ。名前を読んで［取り消す］へ手を動かすのに足り、画面に居座らない長さにした。
// 取り消せる時間がこれより短ければ、その時間で消す。消えたあとも、取り消せるあいだはショートカットとコマンド
// 検索から戻せる。
export const closedSessionToastMs = 8000;

// ClosedSessionToasts は、確かめずに閉じたセッションごとに、閉じたことと［取り消す］を知らせで出す。続けて閉じた
// ものは閉じた順に並べ、どれも自分の時間で消える（前の知らせを置き換えると、先に閉じたものを戻せなくなる）。
// 置く場所と並べ方は FloatNoticeLayer が決める（ほかの短い知らせと同じ積み方）。指やポインタを載せているあいだと、中のボタンにフォーカスがあるあいだは
// 消さない。出入りの動きは index.css の .sshc-float-notice。
export function ClosedSessionToasts({ closed, onUndo, onDismiss }: {
  closed: readonly ClosedSession[];
  onUndo: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  return (
    <FloatNoticeLayer notice={(placement) => (closed.length === 0 ? null : (
      <>
        {closed.map((session) => (
          <ClosedSessionToastCard key={session.id} closed={session} placement={placement} onUndo={onUndo} onDismiss={onDismiss} />
        ))}
      </>
    ))} />
  );
}

function ClosedSessionToastCard({ closed, placement, onUndo, onDismiss }: {
  closed: ClosedSession;
  placement: FloatNoticePlacement;
  onUndo: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  const t = useTranslate();
  const { holding, handlers } = useNoticeHold();
  const dismiss = useCallback(() => onDismiss(closed.id), [closed.id, onDismiss]);
  // 長い名前だけを「…」で縮め、閉じたと分かる語（「を閉じました」「Closed」）は残す。
  const [beforeTitle = "", afterTitle = ""] = t("terminal.closedNotice", { title: titleMarker }).split(titleMarker);
  useEffect(() => {
    if (holding) return;
    const timer = window.setTimeout(dismiss, Math.min(closedSessionToastMs, Math.max(0, closed.undoUntil - Date.now())));
    return () => window.clearTimeout(timer);
  }, [closed.undoUntil, dismiss, holding]);
  return (
    <div
      data-closed-session-toast={closed.id}
      data-placement={placement}
      className="sshc-float-notice pointer-events-auto flex max-w-[min(28rem,100%)] items-center gap-1 rounded-md border border-line bg-toolbar/95 py-1 pl-3 pr-1 text-xs text-ink shadow-float backdrop-blur"
      {...handlers}
    >
      <span title={closed.title} className="flex min-w-0 pr-2">
        {beforeTitle === "" ? null : <span className="shrink-0 whitespace-pre">{beforeTitle}</span>}
        <span className="min-w-0 truncate">{closed.title}</span>
        {afterTitle === "" ? null : <span className="shrink-0 whitespace-pre">{afterTitle}</span>}
      </span>
      <button data-press-shrink="" type="button" onClick={() => onUndo(closed.id)} className={floatNoticeAction}>
        {t("terminal.undoClose")}
      </button>
      <IconButton label={t("terminal.closedNoticeDismiss")} size="compact" onClick={dismiss}>
        <Icon name="close" className="size-3" />
      </IconButton>
    </div>
  );
}
