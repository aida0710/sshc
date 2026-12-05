import { useSharedTurn } from "./useSharedTurn";

// WorkingMark は、終わるまでの時間が分からない作業や読み込みを待つあいだの、回りながら形を変える印である。待つ
// あいだの印は、押したボタンの中も含めて、これ1つにそろえる。色は文字の色を受け継ぐので、置く場所の text-* で
// 変える。プログラムが作業中の印（チャット、セッションの行）は、さし色にする。読み上げには出さず、待っていることは
// 近くの文か aria-busy で伝える。形と動きは index.css の .sshc-working-mark が描き、動きを減らす設定のときは丸の
// まま止まる。
export function WorkingMark({ className = "size-3.5" }: { className?: string }) {
  const mark = useSharedTurn<HTMLSpanElement>();
  return <span ref={mark} aria-hidden="true" className={`sshc-working-mark inline-block shrink-0 bg-current ${className}`} />;
}
