import { useTranslate } from "../i18n/context";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
import { sessionDetailsColumnId, type SessionDetailsColumn } from "./sessionDetailsColumn";

// SessionDetailsButton は、右のセッションの詳細を開け閉めする、見出しのボタンである。分割表示のペインでは出さず、「…」の
// メニューに入れる（TerminalOverflowMenu）。詳細の列は画面に1つなのに、ペインごとにボタンを出すと、狭い見出しの
// 接続名が縮む。
export function SessionDetailsButton({ column }: { column: SessionDetailsColumn }) {
  const t = useTranslate();
  return (
    <IconButton label={t("sessionDetails.heading")} size="toolbar" tone="faint" aria-expanded={column.open} aria-controls={sessionDetailsColumnId}
      className={column.open ? "bg-hover" : "focus:bg-hover"} onClick={column.toggle}>
      <Icon name="inspector" className="size-4" />
    </IconButton>
  );
}
