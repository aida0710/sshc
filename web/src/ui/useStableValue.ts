import { useRef } from "react";

// useStableValue は、中身が同じあいだ、前に受け取った値をそのまま返す。描くたびに作り直す設定のオブジェクトを、
// effect の依存に置けるようにする。中身は JSON で比べるので、JSON に直せる値（文字列・数・真偽値とその入れ物）に使う。
export function useStableValue<Value>(value: Value): Value {
  const kept = useRef(value);
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value;
  return kept.current;
}
