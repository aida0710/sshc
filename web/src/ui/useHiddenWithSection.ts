import { useLayoutEffect, type RefObject } from "react";

// useHiddenWithSection は、createPortal で body に出した枠（ダイアログ、メニュー、吹き出し）を、それを描いた区画が
// 隠れているあいだ隠す。React は、Activity で隠した区画の要素を消すが、区画が portal でほかの場所に出したものは消さない。
// 区画の layout effect は、区画を隠すのと同じ更新で外れ、出し直すときに付け直るので、それに合わせて枠を隠す。
//
// 枠の中へフォーカスを移す hook（useDismissibleLayer）と、枠の大きさを測る hook（useAnchoredMenu）より前に呼ぶ。
// effect は呼んだ順に動き、枠が隠れたままだと、どちらもできない。
export function useHiddenWithSection(frameRef: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!open || frame === null) return;
    frame.style.removeProperty("display");
    return () => {
      frame.style.display = "none";
    };
  }, [frameRef, open]);
}
