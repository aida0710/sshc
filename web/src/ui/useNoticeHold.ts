import { useState, type FocusEvent, type RefObject } from "react";
import { useMouseOver } from "./useMouseOver";

// useNoticeHold は、浮かべた知らせを、マウスのポインタを載せているあいだ、指で触れているあいだ、中のボタンに
// フォーカスがあるあいだ、消さずに止めておくためのものである。handlers を知らせの枠 frame に付ける。マウスを位置でも
// 見るのは、下にある物を押せるようにポインタの操作を受けない知らせでも、載せたことが分かるようにするため。
export function useNoticeHold(frame: RefObject<HTMLElement | null>) {
  const mouseOver = useMouseOver(frame);
  const [held, setHeld] = useState({ pointer: false, focus: false });
  return {
    held: mouseOver || held.pointer || held.focus,
    handlers: {
      onPointerEnter: () => setHeld((current) => ({ ...current, pointer: true })),
      onPointerLeave: () => setHeld((current) => ({ ...current, pointer: false })),
      onFocus: () => setHeld((current) => ({ ...current, focus: true })),
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHeld((current) => ({ ...current, focus: false }));
      },
    },
  };
}
