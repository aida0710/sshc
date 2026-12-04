import { useSharedTurn } from "./useSharedTurn";

// Spinner は、押したボタンの中で、始めた処理を待っている間に回る輪である（Button の busy など）。ボタンの外で
// 作業や読み込みを知らせる印は WorkingMark を使う。色は文字の色を受け継ぐので、置く場所の text-* で変える。
// 読み上げには出さず、待っていることは近くの文か aria-busy で伝える。動きを減らす設定のときは index.css の
// 決まりで止まる。
export function Spinner({ className = "size-3.5" }: { className?: string }) {
  const ring = useSharedTurn<HTMLSpanElement>();
  return (
    <span
      ref={ring}
      aria-hidden="true"
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
    />
  );
}
