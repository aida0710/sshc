import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "../i18n/context";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
import { Presence } from "../ui/Presence";
import { useToastStack } from "../ui/toastStack";
import type { ClosedSession } from "./closedSessions";

// 閉じた知らせを出しておく長さ。名前を読んで［取り消す］へ手を動かすのに足り、画面の下に居座らない長さにした。
// 取り消せる時間がこれより短ければ、その時間で消す。消えたあとも、取り消せるあいだはショートカットとコマンド
// 検索から戻せる。
export const closedSessionToastMs = 8000;

// ClosedSessionToast は、セッションを閉じたことと［取り消す］を、画面の下の知らせで出す。指やポインタを載せて
// いるあいだと、中のボタンにフォーカスがあるあいだは消さない。出入りの動きは index.css の .sshc-float-notice。
export function ClosedSessionToast({ closed, onUndo, onDismiss }: {
  closed: ClosedSession | null;
  onUndo: (id: string) => void;
  onDismiss: () => void;
}) {
  const stack = useToastStack();
  const toast = (
    <Presence>
      {closed === null ? null : <ClosedSessionToastCard key={closed.id} closed={closed} onUndo={onUndo} onDismiss={onDismiss} />}
    </Presence>
  );
  return stack === null ? toast : createPortal(toast, stack);
}

function ClosedSessionToastCard({ closed, onUndo, onDismiss }: {
  closed: ClosedSession;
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
