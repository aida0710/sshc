import { useLayoutEffect, useRef, type RefObject } from "react";

// useFocusBackInList は、編集画面が一覧の代わりに出ているあいだ（listReplaced）、開くときに押した一覧の行を覚え、一覧に
// 戻ったらそこへフォーカスを返す。返さないと、キーボードの操作がページの先頭からやり直しになる。行から開いていないとき
// （メニューの［編集］、［接続先を追加］、URL）や、その行が無くなったときは、一覧に返す。返す値は、一覧の ref に渡す。
export function useFocusBackInList(listReplaced: boolean): RefObject<HTMLElement | null> {
  const list = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const wasReplaced = useRef(false);
  // 隠れた行のフォーカスは、ブラウザが次に描くときに外す。その前に覚える。
  useLayoutEffect(() => {
    if (listReplaced) {
      wasReplaced.current = true;
      opener.current = document.activeElement;
      return;
    }
    if (!wasReplaced.current) return;
    wasReplaced.current = false;
    if (focusLost() && opener.current instanceof HTMLElement) opener.current.focus();
    if (focusLost()) list.current?.focus();
    opener.current = null;
  }, [listReplaced]);
  return list;
}

function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}
