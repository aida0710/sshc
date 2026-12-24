import type { Ref } from "react";
import { useTranslate } from "../i18n/context";
import { sessionDetailsColumnId } from "../terminal/sessionDetailsColumn";

// SessionDetailsPane は、ターミナルの右の、セッションの詳細の列である（幅と動きは shell/sessionDetails.css）。閉じている
// あいだも画面に残し、開け閉めのたびに中身を作り直さない。
export function SessionDetailsPane({ open, slotRef }: { open: boolean; slotRef: Ref<HTMLDivElement> }) {
  const t = useTranslate();
  return (
    <aside id={sessionDetailsColumnId} aria-label={t("sessionDetails.heading")} data-session-details-pane inert={!open} className="on-page-ground">
      <div ref={slotRef} className="h-full overflow-y-auto pb-4 pl-1 pr-3 pt-4" />
    </aside>
  );
}
