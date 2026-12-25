import type { MouseEvent, ReactNode } from "react";
import { WorkingMark } from "./WorkingMark";

// keepFocus は、知らせのボタンをマウスで押しても、フォーカスを今の所（ターミナルなど）に残す。知らせは押したあとに
// 消えるので、ボタンがフォーカスを取ると、続けて打った文字がどこにも届かない。
function keepFocus(event: MouseEvent) {
  event.preventDefault();
}

// FloatNoticeAction は、浮かべた知らせ（FloatNotice）の中のボタンである（［取り消す］、［再接続］、［再実行］）。枠の
// 無い字だけのボタンにするのは、小さな知らせの中で文より目立たせないため。busyLabel を渡すと、待つあいだ、回る印と
// その文に替わる。
export function FloatNoticeAction({ onClick, disabled = false, busy = false, busyLabel, hiddenOnPhone = false, children }: {
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  hiddenOnPhone?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md px-2 py-1 font-semibold text-accent transition-colors hover:bg-hover disabled:text-ink-faint mobile-layout:px-3 ${hiddenOnPhone ? "mobile-layout:hidden" : ""}`}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      {busy && busyLabel !== undefined ? <><WorkingMark className="size-3" />{busyLabel}</> : children}
    </button>
  );
}
