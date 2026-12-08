import { useState, type FocusEvent } from "react";

// useNoticeHold は、しばらくして消える知らせを、指やポインタを載せているあいだと、中のボタンにフォーカスがある
// あいだ止めておくためのものである。handlers を知らせの枠に付け、holding のあいだは消す時計を止める。
export function useNoticeHold() {
  const [held, setHeld] = useState({ pointer: false, focus: false });
  return {
    holding: held.pointer || held.focus,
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
