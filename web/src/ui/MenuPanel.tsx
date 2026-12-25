import type { ReactNode } from "react";
import { AnchoredMenu, type MenuPlacement, type MenuWidth } from "./AnchoredMenu";
import { MenuSheet } from "./MenuSheet";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";

export type { MenuPlacement };

// MenuPanel は、メニューの枠。開いている間だけ描く。PC の組み方では開いたボタンの横（か右クリックした点）に、スマホの
// 組み方では画面の下から出るシートに描く。外を押す・Esc・Android の戻るで onClose を呼び、矢印キーで項目を移る。
// 中身は MenuItems の部品で書く。
export function MenuPanel({ label, width = "regular", sheetFooter, onClose, children, ...placement }: MenuPlacement & {
  // label はメニューの名前。開いたボタンと同じく、何の操作かを言う。シートでは見出しになる。
  label: string;
  // width は PC の組み方での幅。シートは画面の幅に合わせる。
  width?: MenuWidth;
  // sheetFooter は、選ぶときに見たい補足。PC ではメニューの外に出ているものを、場所の無いスマホでシートの下に出す。
  sheetFooter?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const mobile = useMediaQuery(mobileViewportQuery);
  if (mobile) {
    return <MenuSheet label={label} returnFocusRef={placement.anchorRef} footer={sheetFooter} onClose={onClose}>{children}</MenuSheet>;
  }
  return <AnchoredMenu label={label} width={width} placement={placement} onClose={onClose}>{children}</AnchoredMenu>;
}
