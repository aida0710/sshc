import type { ReactNode } from "react";
import { useTouchTerminal } from "../terminal/touchMode";
import { SwipeAwayContext } from "../ui/swipeAwayContext";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";

// NoticeSwipeProvider は、浮かべた知らせを指で払って消せるのを、スマホの組み方で、プリセットのタッチ操作がタッチ
// （自動判定か、固定した設定）のときだけにする。払える知らせは、下にある物の代わりに指を受け取る。マウスで使う画面では
// 払えないのに、下の物だけが押せなくなる。
export function NoticeSwipeProvider({ children }: { children: ReactNode }) {
  const phone = useMediaQuery(mobileViewportQuery);
  const touch = useTouchTerminal();
  return <SwipeAwayContext.Provider value={phone && touch}>{children}</SwipeAwayContext.Provider>;
}
