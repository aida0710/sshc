import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { ToolCallOutcome } from "./toolCallOutcome";

const labels: Record<Exclude<ToolCallOutcome, "finished">, { text: MessageKey; tone: string }> = {
  running: { text: "conversation.toolPending", tone: "text-ink-faint" },
  failed: { text: "conversation.toolErrored", tone: "text-danger" },
  // ユーザーがしたことなので、失敗の色にしない。
  stopped: { text: "conversation.toolStopped", tone: "text-ink-muted" },
};

// ToolCallOutcomeLabel は、ツールの呼び出しの行の右の端に出す、どうなったかの短い文である。終わった呼び出しには出さない。
export function ToolCallOutcomeLabel({ outcome, className }: { outcome: ToolCallOutcome; className: string }) {
  const t = useTranslate();
  if (outcome === "finished") return null;
  const { text, tone } = labels[outcome];
  return <span className={`shrink-0 ${className} ${tone}`}>{t(text)}</span>;
}
