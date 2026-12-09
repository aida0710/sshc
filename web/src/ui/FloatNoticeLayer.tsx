import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { Presence } from "./Presence";
import { useNoticeStacks } from "./toastStack";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";

// FloatNoticePlacement は、浮かべた知らせを置いた端である。出入りの動きの向きが変わる（index.css の
// .sshc-float-notice）。
export type FloatNoticePlacement = "top" | "bottom";

// floatNoticeAction は、浮かべた知らせの中の、字だけのボタンの形である（閉じたセッションの［取り消す］、転送の失敗の
// ［再実行］）。枠のあるボタンにしないのは、小さな知らせの中で文より目立たせないためである。
export const floatNoticeAction = "shrink-0 rounded-md px-2 py-1 font-semibold text-accent transition-colors hover:bg-hover disabled:text-ink-faint mobile-layout:min-h-9 mobile-layout:px-3";

// FloatNoticeLayer は、操作の付いた浮かべた知らせ（閉じたセッションの［取り消す］、転送して開いたリンク）を置く。
// PC では画面の下に、ほかの短い知らせと積んで出す。スマホでは、下にターミナルのキーバーと入力欄があり、覆うと
// 打てないので、上のバーのすぐ下に積んで出す。notice が null を返すと、消える動きのあとに消える。
export function FloatNoticeLayer({ notice }: { notice: (placement: FloatNoticePlacement) => ReactElement | null }) {
  const stacks = useNoticeStacks();
  const phone = useMediaQuery(mobileViewportQuery);
  const shown = <Presence>{notice(phone ? "top" : "bottom")}</Presence>;
  const stack = phone ? stacks.top : stacks.bottom;
  return stack === null ? shown : createPortal(shown, stack);
}
