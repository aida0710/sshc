import { useTranslate } from "../i18n/context";
import type { ConversationChangedLines } from "./conversationBlocks";

// ChangedLinesLabel は、ファイルの増えた行と減った行の数を「+3 −1」の形で出す。読み上げには言葉で伝える。
export function ChangedLinesLabel({ lines }: { lines: ConversationChangedLines }) {
  const t = useTranslate();
  return (
    <span className="shrink-0 font-mono text-xs tabular-nums">
      <span className="sr-only">{t("conversation.changedLines", { added: lines.added, removed: lines.removed })}</span>
      <span aria-hidden="true">
        <span className="text-live">+{lines.added}</span>
        {lines.removed === 0 ? null : <span className="text-danger"> −{lines.removed}</span>}
      </span>
    </span>
  );
}
