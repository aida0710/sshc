import { useCallback, useRef } from "react";

// useStillInUse は、描いたときの value（相手にする sshc エンジンなど）を、画面が今も使っているかを返す関数を返す。
// 答えを待つあいだに画面が別の value へ替わることがある操作が、届いた答えを今の画面に使ってよいかを確かめるのに使う。
// 返す関数は value が替わると替わるので、操作を始めたときのものを呼べば、始めたときの value で比べられる。
export function useStillInUse<T>(value: T): () => boolean {
  const inUse = useRef(value);
  inUse.current = value;
  return useCallback(() => inUse.current === value, [value]);
}
