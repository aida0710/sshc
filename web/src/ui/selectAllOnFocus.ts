import { useRef, type FocusEvent } from "react";

// 名前を変える欄は、今の名前を全部選んで始める。そのまま打てば置き換わり、矢印や End を押せば一部だけを直せる。

// selectAllOnFocus は、フォーカスを受けた欄の文字を全部選ぶ onFocus である。名前を変えるたびに作り直す欄に使う。
export function selectAllOnFocus(event: FocusEvent<HTMLInputElement>) {
  event.currentTarget.select();
}

// useSelectAllOnFirstFocus は、開いて最初にフォーカスを受けたときだけ、欄の文字を全部選ぶ onFocus を返す。確定に失敗して
// 欄へフォーカスを戻す所（InputDialog）で、直している途中の文字を選び直さないために使う。
export function useSelectAllOnFirstFocus(): (event: FocusEvent<HTMLInputElement>) => void {
  const selected = useRef(false);
  return (event) => {
    if (selected.current) return;
    selected.current = true;
    selectAllOnFocus(event);
  };
}
