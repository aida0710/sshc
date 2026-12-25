import { useEffect, useState, type RefObject } from "react";

// useMouseOver は、マウスのポインタが element の上にあるかを返す。element がポインタの操作を受けない
// （pointer-events: none）ときも分かるよう、ウィンドウの中のポインタの動きを聞き、位置を element の枠と比べる。
// 右と下の端は含めない。まだ描かれていない、大きさの無い枠に載ったことにしないためである。
// 短い知らせは、下にある物を押せるようにポインタの操作を受けないので、載せたかどうかをこの方法で知る。
// 指とペンは数えない。画面に触れているあいだしか位置が無く、載せて読むことができないためである。
export function useMouseOver(element: RefObject<HTMLElement | null>): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const follow = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.pointerType === "pen") return;
      const frame = element.current?.getBoundingClientRect();
      setOver(frame !== undefined && event.clientX >= frame.left && event.clientX < frame.right && event.clientY >= frame.top && event.clientY < frame.bottom);
    };
    const leaveWindow = () => setOver(false);
    window.addEventListener("pointermove", follow);
    document.documentElement.addEventListener("pointerleave", leaveWindow);
    return () => {
      window.removeEventListener("pointermove", follow);
      document.documentElement.removeEventListener("pointerleave", leaveWindow);
    };
  }, [element]);
  return over;
}
