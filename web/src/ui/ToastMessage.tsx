import type { ReactNode, Ref } from "react";
import { Icon } from "./icons";
import { NoticeCountdownBar, noticeCountdownFrame } from "./NoticeCountdownBar";
import type { ToastTone } from "./toastContext";

// ToastMessage は、短い知らせ一つの見た目である。置く場所（画面の下、ターミナルの右下）は
// 呼び手が className で決め、出入りの動きは呼び手が Presence で付ける。押せる物を覆わないよう、ポインタの操作は受けない。
export function ToastMessage({
  tone = "neutral",
  role,
  className = "",
  countdown,
  frameRef,
  children,
}: {
  tone?: ToastTone;
  role?: "status";
  className?: string;
  // countdown は、消えるまでの残り時間の帯。turn は数え直すたびに替わる値で、帯を最初から描き直す。paused のあいだは、
  // 帯を止める。
  countdown?: { remainingMs: number; turn: number | string; paused?: boolean };
  // frameRef は、知らせの枠を入れる ref である。
  frameRef?: Ref<HTMLParagraphElement>;
  children: ReactNode;
}) {
  return (
    <p
      ref={frameRef}
      role={role}
      className={`pointer-events-none flex items-center gap-2 rounded-md border border-line bg-toolbar/95 px-3 py-2 text-xs text-ink shadow-float ${noticeCountdownFrame} ${className}`}
    >
      {tone === "success" ? <Icon name="check" className="size-3.5 shrink-0 text-live" /> : null}
      {children}
      {countdown === undefined ? null : <NoticeCountdownBar key={countdown.turn} remainingMs={countdown.remainingMs} paused={countdown.paused ?? false} />}
    </p>
  );
}
