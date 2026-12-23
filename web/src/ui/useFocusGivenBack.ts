import { useLayoutEffect, useRef, type RefObject } from "react";

// useFocusGivenBack は、返した ref の要素がフォーカスを持ったまま画面から消えるときに、giveBack でフォーカスの行き先を
// 決める。決めないと、ブラウザはフォーカスをページ全体へ移し、続けて打った文字がどこにも届かない。
export function useFocusGivenBack<Element extends HTMLElement>(giveBack: () => void): RefObject<Element | null> {
  const element = useRef<Element>(null);
  const latestGiveBack = useRef(giveBack);
  latestGiveBack.current = giveBack;
  // layout effect の後始末は、要素がページから外される前に走るので、フォーカスが中にあったかをまだ見分けられる。
  useLayoutEffect(() => {
    const node = element.current;
    return () => {
      if (node?.contains(document.activeElement)) latestGiveBack.current();
    };
  }, []);
  return element;
}
