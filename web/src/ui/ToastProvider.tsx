import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FloatNotice } from "./FloatNotice";
import { ToastContext, toastVisibleMs, type ShowToast, type ToastTone } from "./toastContext";
import { Presence } from "./Presence";
import { noticePosition } from "./noticePositionPrototype";
import { ToastStackContext } from "./toastStack";
import { noticeStackProps } from "./useDismissibleLayer";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";

// key は ShowToast の key。turn は、出すたび・文を替えるたびに替わる値で、消えるまでの時間を数え直すのに使う
// （FloatNotice）。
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
  const [navigationStack, setNavigationStack] = useState<HTMLElement | null>(null);
  const phone = useMediaQuery(mobileViewportQuery);
  const stacks = useMemo(
    () => ({ bottom: stack, top: topStack, navigation: navigationStack, offerNavigation: setNavigationStack }),
    [stack, topStack, navigationStack],
  );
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

  // 時間が来た知らせと、払って消した知らせだけを消す。そのあいだに出た別の知らせは残す。
  const dismissToast = useCallback((id: number) => setToast((current) => (current?.id === id ? null : current)), []);

  const shownToast = (
    <Presence>
      {toast === null ? null : (
        <FloatNotice key={toast.id} turn={toast.turn} tone={toast.tone} visibleMs={toastVisibleMs} onDismiss={() => dismissToast(toast.id)}>
          {toast.message}
        </FloatNotice>
      )}
    </Presence>
  );
  // 試作の案B。引き出したナビゲーションの中に並べた知らせの上に、短い知らせを重ねない。
  const toastInNavigation = noticePosition === "navigation" && navigationStack !== null;
  return (
    <ToastContext.Provider value={showToast}>
      <ToastStackContext.Provider value={stacks}>{children}</ToastStackContext.Provider>
      {phone ? (
        <div
          ref={setTopStack}
          role="status"
          {...noticeStackProps}
          className="pointer-events-none fixed inset-x-0 top-below-phone-top-bar z-above-dialog flex flex-col items-center gap-2 px-4"
        />
      ) : null}
      <div
        ref={setStack}
        role="status"
        data-notice-stack-bottom={noticePosition === "bottom" && navigationStack !== null ? "above-navigation-foot" : undefined}
        {...noticeStackProps}
        className={`pointer-events-none fixed inset-x-0 bottom-[calc(var(--notice-stack-lift,0px)+max(1rem+var(--mobile-navigation-inset),1rem+env(safe-area-inset-bottom,0px)))] z-above-dialog flex flex-col-reverse gap-2 px-4 ${stackAlignment}`}
      >
        {toastInNavigation ? null : shownToast}
      </div>
      {toastInNavigation ? createPortal(shownToast, navigationStack) : null}
    </ToastContext.Provider>
  );
}
