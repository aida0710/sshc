import { useCallback, useState } from "react";

// usePendingResult は、押した操作が Promise を返したとき、それが終わるまで pending を true にする。
// ダイアログが「閉じずに待つ」ときに、ボタンを busy にしてダイアログを閉じる操作を止めるのに使う。
// 失敗の文は呼び手が別に出すので、ここでは失敗を説明しない。
export function usePendingResult() {
  const [pending, setPending] = useState(false);
  // wait は、result を待つ間 pending を true にし、result の値をそのまま返す（失敗もそのまま投げる）。
  // 失敗しても pending は戻す。
  const wait = useCallback(async <T,>(result: Promise<T>): Promise<T> => {
    setPending(true);
    try {
      return await result;
    } finally {
      setPending(false);
    }
  }, []);
  // watch は、結果を使わない操作のための wait である。Promise を返さない操作は待たない。
  const watch = useCallback((result: void | Promise<unknown>) => {
    if (result === undefined) return;
    wait(result).catch(() => undefined);
  }, [wait]);
  return { pending, watch, wait };
}
