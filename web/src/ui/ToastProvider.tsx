import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ToastContext, type ShowToast, type ToastTone } from "./toastContext";
import { Presence } from "./Presence";
import { ToastMessage } from "./ToastMessage";
import { ToastStackContext } from "./toastStack";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";

// 一行の知らせを読み切れて、居座らない長さ。Terminal の知らせと同じにする。
export const toastVisibleMs = 2500;

// key は ShowToast の key。文を替えると別の値になるので、消えるまでの時間を数え直す（下の effect）。
// turn は、出すたび・文を替えるたびに替わる値で、残り時間の帯を最初から描き直すのに使う。
type VisibleToast = { id: number; turn: number; message: string; tone: ToastTone; key: string | undefined };

// 知らせを積む場所の並べ方。PC の組み方では画面の右下に積み、右の端をそろえる。幅の違う知らせが積まれても、×が縦に
// そろう。スマホの組み方では、幅が狭いので中央に積む。
const stackAlignment = "items-end mobile-layout:items-center";

// ToastProvider は、アプリに一つだけ置き、useToast で出した知らせを画面の下（PC の組み方では右下）に出す。スマホの
// 浮かせた下タブがあれば、その上に出す。
// 読み上げの領域は常に置いておき、中身を入れ替えて読ませる（出すたびに領域を作ると
// 読み上げられないことがある）。操作の付いた知らせ（useNoticeStacks）も同じ領域に出し、短い知らせの上に積む。
// スマホの組み方では、下にターミナルのキーバーと入力欄があり、覆うと打てないので、操作の付いた知らせは上のバーの
// すぐ下に積む領域を別に置く。
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<VisibleToast | null>(null);
  const [stack, setStack] = useState<HTMLElement | null>(null);
  const [topStack, setTopStack] = useState<HTMLElement | null>(null);
  const phone = useMediaQuery(mobileViewportQuery);
  const stacks = useMemo(() => ({ bottom: stack, top: topStack }), [stack, topStack]);
  const nextId = useRef(0);
  const showToast = useCallback<ShowToast>((message, options) => {
    nextId.current += 1;
    const id = nextId.current;
    const key = options?.key;
    const tone = options?.tone ?? "neutral";
    setToast((current) => current !== null && key !== undefined && current.key === key
      ? { ...current, turn: id, message, tone }
      : { id, turn: id, message, tone, key });
  }, []);

  useEffect(() => {
    if (toast === null) return;
    const timer = window.setTimeout(() => setToast(null), toastVisibleMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext.Provider value={showToast}>
      <ToastStackContext.Provider value={stacks}>{children}</ToastStackContext.Provider>
      {phone ? (
        <div
          ref={setTopStack}
          role="status"
          className="pointer-events-none fixed inset-x-0 top-[calc(var(--app-viewport-top,0px)+3.5rem)] z-above-dialog flex flex-col items-center gap-2 px-4"
        />
      ) : null}
      <div
        ref={setStack}
        role="status"
        className={`pointer-events-none fixed inset-x-0 bottom-[calc(var(--notice-stack-lift,0px)+max(1rem+var(--mobile-navigation-inset),1rem+env(safe-area-inset-bottom,0px)))] z-above-dialog flex flex-col-reverse gap-2 px-4 ${stackAlignment}`}
      >
        <Presence>
          {toast === null ? null : (
            <ToastMessage key={toast.id} tone={toast.tone} className="max-w-md" countdown={{ remainingMs: toastVisibleMs, turn: toast.turn }}>
              {toast.message}
            </ToastMessage>
          )}
        </Presence>
      </div>
    </ToastContext.Provider>
  );
}
