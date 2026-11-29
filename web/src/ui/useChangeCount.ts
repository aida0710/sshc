import { useState } from "react";

// useChangeCount は、value が前の描画から変わった回数である。変わった描画の中で数を上げ直す（React の「前の描画の
// 値を覚える」書き方）ので、変わった描画からもう新しい数になる。比べるのは Object.is。
export function useChangeCount<T>(value: T): number {
  const [seen, setSeen] = useState({ value, count: 0 });
  if (Object.is(seen.value, value)) return seen.count;
  const next = { value, count: seen.count + 1 };
  setSeen(next);
  return next.count;
}
