import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { FloatNoticePlacementContext } from "./floatNoticePlacement";
import { Presence } from "./Presence";
import { useNoticeStacks } from "./toastStack";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";

// FloatNoticeLayer は、操作の付いた浮かべた知らせ（閉じたセッションと削除の［取り消す］、転送して開いたリンク、転送の
// 失敗）を、アプリの知らせを積む場所に置く。PC では画面の下に、ほかの短い知らせと積んで出す。スマホでは、下に
// ターミナルのキーバーと入力欄があり、覆うと打てないので、上のバーのすぐ下に積んで出す。children を null にすると、
// 消える動きのあとに消える。
export function FloatNoticeLayer({ children }: { children: ReactElement | null }) {
  const stacks = useNoticeStacks();
  const phone = useMediaQuery(mobileViewportQuery);
  const stack = phone ? stacks.top : stacks.bottom;
  const shown = (
    <FloatNoticePlacementContext.Provider value={phone ? "top" : "bottom"}>
      <Presence>{children}</Presence>
    </FloatNoticePlacementContext.Provider>
  );
  return stack === null ? shown : createPortal(shown, stack);
}
