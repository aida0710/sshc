import type { ReactNode } from "react";
import { FloatNoticePlacementContext, type FloatNoticePlacement } from "./floatNoticePlacement";

// FloatNoticeStack は、区画（ターミナル、チャット）の端の中央に、浮かべた知らせを積む場所である。先に書いた知らせが
// 端に近い。同じ端に出る知らせはすべてここへ入れ、位置を1つずつ決めない。別々に置くと、同時に出たときに重なる。
export function FloatNoticeStack({ placement, children }: { placement: FloatNoticePlacement; children: ReactNode }) {
  return (
    <FloatNoticePlacementContext.Provider value={placement}>
      <div className={`pointer-events-none absolute inset-x-2 z-40 flex items-center gap-2 ${placement === "top" ? "top-3 flex-col" : "bottom-3 flex-col-reverse"}`}>
        {children}
      </div>
    </FloatNoticePlacementContext.Provider>
  );
}
