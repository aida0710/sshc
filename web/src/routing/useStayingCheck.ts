import { useCallback, useEffect, useRef } from "react";
import type { BrowserLocation } from "./useSectionRoute";

// useStayingCheck は、待つ処理の前に呼ぶ関数を返す。その関数が返す確認は、待つあいだもユーザーが同じ場所にいれば
// true になる。終わった書き込みが URL を替える前に確かめ、ほかの場所へ移った人を連れ戻さないようにする。
export function useStayingCheck(location: BrowserLocation): () => () => boolean {
  const url = `${location.pathname}${location.search}`;
  const shownURL = useRef<string | null>(url);
  useEffect(() => {
    shownURL.current = url;
    return () => {
      shownURL.current = null;
    };
  }, [url]);
  return useCallback(() => {
    const startedAt = shownURL.current;
    return () => startedAt !== null && shownURL.current === startedAt;
  }, []);
}
