import { useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNotice } from "./FloatNotice";
import { FloatNoticeAction } from "./FloatNoticeAction";

// UndoNoticeCard は、取り消せる操作をしたことの知らせ1つである（閉じたセッション、削除）。何をしたかの文と
// ［取り消す］と×を並べ、取り消せなくなる時刻に消す。載せているあいだも、取り消せる時間は減る。文は1行に縮めず、
// FloatNotice の折り返しに任せる。スマホでは、縮めた名前を読む手段が無いためである。
export function UndoNoticeCard({ undoUntil, onUndo, onDismiss, marker, children }: {
  // undoUntil は、取り消せなくなる時刻（ミリ秒）である。
  undoUntil: number;
  onUndo: () => void;
  onDismiss: () => void;
  marker: Readonly<Record<`data-${string}`, string>>;
  children: ReactNode;
}) {
  const t = useTranslate();
  const [shownAt] = useState(() => Date.now());
  return (
    <FloatNotice
      marker={marker}
      visibleMs={undoUntil - shownAt}
      countsWhileHeld
      onDismiss={onDismiss}
      closeButton
      actions={<FloatNoticeAction onClick={onUndo}>{t("floatNotice.undo")}</FloatNoticeAction>}
    >
      {children}
    </FloatNotice>
  );
}
