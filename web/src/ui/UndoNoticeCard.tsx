import { useEffect, useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { floatNoticeAction, type FloatNoticePlacement } from "./FloatNoticeLayer";
import { IconButton } from "./IconButton";
import { Icon } from "./icons";
import { NoticeCountdownBar, noticeCountdownFrame } from "./NoticeCountdownBar";
import { useNoticeHold } from "./useNoticeHold";

// UndoNoticeCard は、取り消せる操作をしたことの知らせ1つである（閉じたセッション、削除）。何をしたかの文と
// ［取り消す］と×を並べ、取り消せなくなる時刻に消す。指やポインタを載せているあいだと、中のボタンにフォーカスが
// あるあいだは消さない。置く場所と並べ方は FloatNoticeLayer が決める。出入りの動きは index.css の .sshc-float-notice。
export function UndoNoticeCard({ placement, undoUntil, onUndo, onDismiss, marker, children }: {
  placement: FloatNoticePlacement;
  // undoUntil は、取り消せなくなる時刻（ミリ秒）である。
  undoUntil: number;
  onUndo: () => void;
  onDismiss: () => void;
  // marker は、知らせの種類とどの知らせかを表す data 属性である。テストが知らせを探すのに使う。
  marker: Readonly<Record<`data-${string}`, string>>;
  children: ReactNode;
}) {
  const t = useTranslate();
  const { holding, handlers } = useNoticeHold();
  // 残り時間の帯は、出たときから取り消せなくなる時刻までを表す。載せているあいだも取り消せる時間は減るので、帯は止めない。
  const [remainingWhenShownMs] = useState(() => undoUntil - Date.now());
  useEffect(() => {
    if (holding) return;
    const timer = window.setTimeout(onDismiss, Math.max(0, undoUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [holding, onDismiss, undoUntil]);
  return (
    <div
      {...marker}
      data-placement={placement}
      className={`sshc-float-notice pointer-events-auto flex max-w-[min(28rem,100%)] items-center gap-1 rounded-md border border-line bg-toolbar/95 py-1 pl-3 pr-1 text-xs text-ink shadow-float backdrop-blur ${noticeCountdownFrame}`}
      {...handlers}
    >
      {children}
      <button type="button" onClick={onUndo} className={floatNoticeAction}>
        {t("floatNotice.undo")}
      </button>
      <IconButton label={t("floatNotice.dismiss")} size="compact" onClick={onDismiss}>
        <Icon name="close" className="size-3" />
      </IconButton>
      <NoticeCountdownBar remainingMs={remainingWhenShownMs} />
    </div>
  );
}
