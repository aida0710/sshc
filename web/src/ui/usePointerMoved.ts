import { useCallback, useEffect, useRef } from "react";

type PointerPlace = { x: number; y: number };

// usePointerMoved は、いま届いている mousemove で、ポインターが実際に動いたかを答える関数を返す。ブラウザによっては、
// 動いていないポインターの下で画面が替わったときにも、同じ位置のまま mousemove を送る。
export function usePointerMoved(): () => boolean {
  const places = useRef<{ before: PointerPlace | null; now: PointerPlace | null }>({ before: null, now: null });
  useEffect(() => {
    const remember = (event: MouseEvent) => {
      places.current = { before: places.current.now, now: { x: event.clientX, y: event.clientY } };
    };
    // 答えを聞く側のハンドラより先に覚えるため、捕まえる段階で受ける。
    window.addEventListener("mousemove", remember, true);
    return () => window.removeEventListener("mousemove", remember, true);
  }, []);
  return useCallback(() => {
    const { before, now } = places.current;
    return before === null || before.x !== now?.x || before.y !== now.y;
  }, []);
}
