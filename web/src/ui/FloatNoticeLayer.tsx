import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { FloatNoticePlacementContext, type FloatNoticePlacement } from "./floatNoticePlacement";
import { noticePosition } from "./noticePositionPrototype";
import { Presence } from "./Presence";
import { useNoticeStacks, type NoticeStacks } from "./toastStack";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";

// FloatNoticeLayer は、操作の付いた浮かべた知らせ（閉じたセッションと削除の［取り消す］、転送して開いたリンク、転送の
// 失敗）を、アプリの知らせを積む場所に置く。PC では画面の下に、ほかの短い知らせと積んで出す。スマホでは、下に
// ターミナルのキーバーと入力欄があり、覆うと打てないので、上のバーのすぐ下に積んで出す。children を null にすると、
// 消える動きのあとに消える。
export function FloatNoticeLayer({ children }: { children: ReactElement | null }) {
  const stacks = useNoticeStacks();
  const phone = useMediaQuery(mobileViewportQuery);
  const { placement, stack } = phone ? phoneStackOf(stacks) : { placement: "bottom" as const, stack: stacks.bottom };
  const shown = (
    <FloatNoticePlacementContext.Provider value={placement}>
      <Presence>{children}</Presence>
    </FloatNoticePlacementContext.Provider>
  );
  return stack === null ? shown : createPortal(shown, stack);
}

// phoneStackOf は、スマホの組み方で積む場所と、その端を返す。ナビゲーションを引き出しているあいだは、ターミナルの
// キーバーと入力欄がその後ろに隠れるので、上のバーの下を避けて、セッションの行と×を覆わない所に積む。
function phoneStackOf(stacks: NoticeStacks): { placement: FloatNoticePlacement; stack: HTMLElement | null } {
  if (stacks.navigation !== null && noticePosition === "bottom") return { placement: "bottom", stack: stacks.bottom };
  if (stacks.navigation !== null && noticePosition === "navigation") return { placement: "bottom", stack: stacks.navigation };
  return { placement: "top", stack: stacks.top };
}
