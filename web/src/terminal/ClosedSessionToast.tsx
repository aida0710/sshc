import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "../i18n/context";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
import { Presence } from "../ui/Presence";
import { useToastStack } from "../ui/toastStack";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import type { ClosedSession } from "./closedSessions";

// 閉じた知らせを出しておく長さ。名前を読んで［取り消す］へ手を動かすのに足り、画面に居座らない長さにした。
// 取り消せる時間がこれより短ければ、その時間で消す。消えたあとも、取り消せるあいだはショートカットとコマンド
// 検索から戻せる。
export const closedSessionToastMs = 8000;

// ClosedSessionToast は、セッションを閉じたことと［取り消す］を知らせで出す。PC では画面の下に、ほかの短い知らせと
// 積んで出す。スマホでは、下にターミナルのキーバーと入力欄があり、8秒も覆うと打てないので、上のバーのすぐ下に出す。
// 指やポインタを載せているあいだと、中のボタンにフォーカスがあるあいだは消さない。出入りの動きは index.css の
// .sshc-float-notice。
export function ClosedSessionToast({ closed, onUndo, onDismiss }: {
  closed: ClosedSession | null;
  onUndo: (id: string) => void;
  onDismiss: () => void;
}) {
  const stack = useToastStack();
  const phone = useMediaQuery(mobileViewportQuery);
  const toast = (
    <Presence>
      {closed === null ? null : <ClosedSessionToastCard key={closed.id} closed={closed} placement={phone ? "top" : "bottom"} onUndo={onUndo} onDismiss={onDismiss} />}
    </Presence>
  );
  if (phone) {
    return (
      <div role="status" className="pointer-events-none fixed inset-x-0 top-[calc(var(--app-viewport-top,0px)+3.5rem)] z-above-dialog flex justify-center px-4">
        {toast}
      </div>
    );
  }
  return stack === null ? toast : createPortal(toast, stack);
}

function ClosedSessionToastCard({ closed, placement, onUndo, onDismiss }: {
  closed: ClosedSession;
  placement: "top" | "bottom";
  onUndo: (id: string) => void;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  const [held, setHeld] = useState({ pointer: false, focus: false });
  const holding = held.pointer || held.focus;
  useEffect(() => {
    if (holding) return;
    const timer = window.setTimeout(onDismiss, Math.min(closedSessionToastMs, Math.max(0, closed.undoUntil - Date.now())));
    return () => window.clearTimeout(timer);
  }, [closed.undoUntil, holding, onDismiss]);
  return (
    <div
      data-closed-session-toast={closed.id}
      data-placement={placement}
      className="sshc-float-notice pointer-events-auto flex max-w-md items-center gap-1 rounded-md border border-line bg-toolbar/95 py-1 pl-3 pr-1 text-xs text-ink shadow-float"
      onPointerEnter={() => setHeld((current) => ({ ...current, pointer: true }))}
      onPointerLeave={() => setHeld((current) => ({ ...current, pointer: false }))}
      onFocus={() => setHeld((current) => ({ ...current, focus: true }))}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHeld((current) => ({ ...current, focus: false }));
      }}
    >
      <span title={closed.title} className="min-w-0 truncate pr-2">{t("terminal.closedNotice", { title: closed.title })}</span>
      <button data-press-shrink="" type="button" onClick={() => onUndo(closed.id)}
        className="shrink-0 rounded-md px-2 py-1 font-semibold text-accent transition-colors duration-150 hover:bg-hover mobile-layout:min-h-9 mobile-layout:px-3">
        {t("terminal.undoClose")}
      </button>
      <IconButton label={t("terminal.closedNoticeDismiss")} size="compact" onClick={onDismiss}>
        <Icon name="close" className="size-3" />
      </IconButton>
    </div>
  );
}
