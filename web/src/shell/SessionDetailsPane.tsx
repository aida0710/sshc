import type { Ref } from "react";
import { useTranslate } from "../i18n/context";
import { sessionDetailsColumnId } from "../terminal/sessionDetailsColumn";

// SessionDetailsPane は、ターミナルの右の、セッションの詳細の列である（幅と動きは shell/sessionDetails.css）。閉じている
// あいだも画面に残し、開け閉めのたびに中身を作り直さない。
export function SessionDetailsPane({ open, slotRef }: { open: boolean; slotRef: Ref<HTMLDivElement> }) {
  const t = useTranslate();
  return (
    <aside id={sessionDetailsColumnId} aria-label={t("sessionDetails.heading")} data-session-details-pane inert={!open} className="on-page-ground">
      {/* relative は、中の読み上げだけの文（sr-only）の位置の基準をこの箱にする。外の箱が基準だと、この列では切り取れず、
          列を閉じていても、その分だけページが広がって画面がまるごと動く。 */}
      <div ref={slotRef} className="relative h-full overflow-y-auto pb-4 pl-1 pr-3 pt-4" />
    </aside>
  );
}
