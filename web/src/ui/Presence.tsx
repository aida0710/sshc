import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { PresenceExitingContext } from "./presenceExiting";

// Presence は、浮かべた知らせ（トースト、ティップ）の出入りに動きを付ける。動きそのものは index.css の
// [data-presence] の規則にある。children を null にしても、消える動きが終わるまで最後の children を描き続ける。
// 消えかけのあいだは inert にして、押す・載せる・読み上げの対象から外す。
export function Presence({ children }: { children: ReactElement | null }) {
  const [lastShown, setLastShown] = useState<ReactElement | null>(children);
  // 消えた回の描画で最後の children を描けるよう、出ているあいだの children を描くたびに覚える。
  if (children !== null && children !== lastShown) setLastShown(children);
  const exiting = children === null && lastShown !== null;
  const frame = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!exiting) return;
    const motions = exitMotionsOf(frame.current);
    // 動きが無ければ、消えかけを1コマも描かずに消す。
    if (motions.length === 0) {
      setLastShown(null);
      return;
    }
    let current = true;
    // 出し直すと消える動きは取り消され、finished は reject する。そのときは current が false なので消さない。
    void Promise.allSettled(motions.map((motion) => motion.finished)).then(() => {
      if (current) setLastShown(null);
    });
    return () => {
      current = false;
    };
  }, [exiting]);

  const shown = children ?? lastShown;
  if (shown === null) return null;
  // 子の DOM を出ているときと同じ位置に置き続けるので、消える動きは今の見た目から始まる。
  return (
    <div ref={frame} data-presence={exiting ? "exiting" : "shown"} inert={exiting} className="contents">
      <PresenceExitingContext.Provider value={exiting}>{shown}</PresenceExitingContext.Provider>
    </div>
  );
}

// exitMotionsOf は、消える動きとして待つもの。frame の子そのものの、終わりのある動きだけを待つ（中の回る印の
// ように終わらない動きは待たない）。見えていないタブでは動きが進まないので、待たずに消す。
function exitMotionsOf(frame: HTMLElement | null): Animation[] {
  if (frame === null || document.hidden) return [];
  return [...frame.children]
    .flatMap((child) => (typeof child.getAnimations === "function" ? child.getAnimations() : []))
    .filter((motion) => motion.effect?.getComputedTiming().endTime !== Infinity);
}
