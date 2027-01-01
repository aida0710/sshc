import { useLayoutEffect, type CSSProperties, type RefObject } from "react";

// hiddenFrameStyle は、useHiddenWithSection に渡す枠の style に初めから付ける。隠れた区画で新しく開いた枠（読み込みの
// 途中でほかの画面へ移ったファイルのエディタなど）は、React が body に出すのに layout effect は動かさないので、隠して
// 描き、区画が出ているときだけ useHiddenWithSection が出す。
export const hiddenFrameStyle = { display: "none" } as const satisfies CSSProperties;

// useHiddenWithSection は、createPortal で body に出した枠（ダイアログ、メニュー、吹き出し）を、それを描いた区画が
// 隠れているあいだ隠す。React は、Activity で隠した区画の要素を消すが、区画が portal でほかの場所に出したものは消さない。
// 区画の layout effect は、区画を隠すのと同じ更新で外れ、出し直すときに付け直るので、それに合わせて枠を隠す。
//
// 枠の中へフォーカスを移す hook（useDismissibleLayer）と、枠の大きさを測る hook（useAnchoredMenu）より前に呼ぶ。
// effect は呼んだ順に動き、枠が隠れたままだと、どちらもできない。枠の中の部品の layout effect は、枠を出すより前に動く。
// そこで大きさや動きを読む部品は、出たあとに読み直す（useLayoutSize の ResizeObserver、useSharedTurn の useEffect）。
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
