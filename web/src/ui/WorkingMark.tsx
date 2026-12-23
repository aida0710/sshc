import type { ComponentPropsWithoutRef, CSSProperties } from "react";
import { useSharedTurn } from "./useSharedTurn";
import { workingMarkFrameCount, workingMarkFramePitch, workingMarkPath, workingMarkViewBox } from "./workingMarkShape";

const frames = { "--working-mark-frames": workingMarkFrameCount, "--working-mark-pitch": workingMarkFramePitch } as CSSProperties;

// WorkingMark は、終わるまでの時間が分からない作業や読み込みを待つあいだの、回りながら形を変える印である。待つ
// あいだの印は、押したボタンの中も含めて、これ1つにそろえる。色は文字の色を受け継ぐので、置く場所の text-* で
// 変える。プログラムが作業中の印（チャット、セッションの行）は、さし色にする。読み上げには出さず、待っていることは
// 近くの文か aria-busy で伝える。形は workingMarkShape.ts が、動きは index.css の .sshc-working-mark が決め、動きを
// 減らす設定のときは丸のまま止まる。
export function WorkingMark({ className = "size-3.5", ...attributes }: ComponentPropsWithoutRef<"span">) {
  const mark = useSharedTurn<HTMLSpanElement>();
  return (
    <span ref={mark} aria-hidden="true" {...attributes} className={`sshc-working-mark inline-block shrink-0 ${className}`}>
      <span className="sshc-working-mark-window">
        <svg className="sshc-working-mark-strip" style={frames} viewBox={workingMarkViewBox} preserveAspectRatio="none">
          <path fill="currentColor" d={workingMarkPath} />
        </svg>
      </span>
    </span>
  );
}
