import { useEffect, useRef, type ReactNode } from "react";
import { ToastMessage } from "./ToastMessage";
import type { ToastTone } from "./toastContext";
import { useMouseOver } from "./useMouseOver";

// 一行の知らせを読み切れて、居座らない長さ。
export const toastVisibleMs = 2500;

// ExpiringToast は、しばらくして消える短い知らせ1つである。toastVisibleMs だけ出してから onExpire を呼び、消すのは
// 呼び手に任せる。マウスのポインタを載せているあいだは時計を止め、離すと最初から数える。読んでいる途中で消えないように
// するためである。残り時間の帯も、同じに止めて数え直す。
export function ExpiringToast({ turn, onExpire, tone, role, className, children }: {
  // turn は、文を替えたときに替わる値である。替わると、消すまでの時間を最初から数える。
  turn: number | string;
  onExpire: () => void;
  tone?: ToastTone;
  role?: "status";
  className?: string;
  children: ReactNode;
}) {
  const frame = useRef<HTMLParagraphElement>(null);
  const held = useMouseOver(frame);
  // 呼び手は描くたびに新しい関数を渡してよい。関数が替わっただけで数え直さないよう、最後に渡されたものを呼ぶ。
  const expire = useRef(onExpire);
  expire.current = onExpire;
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => expire.current(), toastVisibleMs);
    return () => window.clearTimeout(timer);
  }, [held, turn]);
  return (
    <ToastMessage
      frameRef={frame}
      {...(tone === undefined ? {} : { tone })}
      {...(role === undefined ? {} : { role })}
      {...(className === undefined ? {} : { className })}
      countdown={{ remainingMs: toastVisibleMs, turn: `${turn}:${held ? "held" : "counting"}`, paused: held }}
    >
      {children}
    </ToastMessage>
  );
}
