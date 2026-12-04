import { useSharedTurn } from "./useSharedTurn";

// WorkingMark は、終わるまでの時間が分からない作業や読み込みのあいだ、回りながら形を変える印である。色は文字の色を
// 受け継ぐので、置く場所の text-* で変える。プログラムが作業中の印（チャット、セッションの行）は、さし色にする。
// 押したボタンの中で待つ印は、これではなく Spinner（回る輪）を使う。読み上げには出さず、待っていることは近くの文か
// aria-busy で伝える。形と動きは index.css の .sshc-working-mark が描き、動きを減らす設定のときは丸のまま止まる。
export function WorkingMark({ className = "size-3.5" }: { className?: string }) {
  const mark = useSharedTurn<HTMLSpanElement>();
  return <span ref={mark} aria-hidden="true" className={`sshc-working-mark inline-block shrink-0 bg-current ${className}`} />;
}
