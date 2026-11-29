import { useEffect, useState, type DragEvent } from "react";
import { sessionDragMimeType } from "../terminal/sessionDrag";
import { useHeldSession } from "../terminal/useHeldSession";
import type { SplitViewController } from "./useSplitView";

// useSplitReleaseDrop は、サイドバーを、分割表示からつかんだセッションを分割表示から外す落とし先にする。
// 外すのは、ペインの見出しか Split views の行からつかんだ、分割表示の中のセッションだけである。ワークスペースの
// 一覧にあるセッションの行は、並べ替えるか別のワークスペースへ移すためにつかむので、落としても分割表示に残す。
// Split views の一覧の上は、つかんだ場所へ戻しただけなので受け取らない。
//
// 落とした場所がワークスペースの見出しの行やセッションの並びなら、そこも自分の drop を受け取って、セッションを移す。
// そのため、ここは drop をキャプチャの段階で受け、止めずに先へ通す。
export function useSplitReleaseDrop(splitView: Pick<SplitViewController, "groupBySession" | "removeFromSplit">) {
  const held = useHeldSession();
  const [over, setOver] = useState(false);
  const releasing = held !== null && held.fromSplit && splitView.groupBySession.has(held.sessionId) ? held.sessionId : null;

  // 離したあとや、ドラッグの途中で分割表示が無くなったあとに、上にある印を残さない。
  useEffect(() => {
    if (releasing === null) setOver(false);
  }, [releasing]);

  function takes(event: DragEvent): boolean {
    if (releasing === null || !event.dataTransfer.types.includes(sessionDragMimeType)) return false;
    return !(event.target instanceof Element && event.target.closest("[data-split-groups]") !== null);
  }

  return {
    // accepts は、いまつかんでいるセッションを、サイドバーへ落とすと分割表示から外せるか。
    accepts: releasing !== null,
    // over は、そのセッションが、落とせば外れる場所の上にあるか。
    over: releasing !== null && over,
    dropProps: {
      onDragOver(event: DragEvent) {
        if (!takes(event)) {
          setOver(false);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave(event: DragEvent) {
        // サイドバーの中の行へ移っただけなら、出ていない。
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setOver(false);
      },
      onDropCapture(event: DragEvent) {
        setOver(false);
        if (releasing === null || !takes(event)) return;
        event.preventDefault();
        splitView.removeFromSplit(releasing);
      },
    },
  };
}
