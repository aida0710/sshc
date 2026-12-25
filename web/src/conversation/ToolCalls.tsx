import { useState } from "react";
import { useTranslate, type Translate } from "../i18n/context";
import { Icon } from "../ui/icons";
import type { IdentifiedToolCall } from "./conversationBlocks";
import { hasContents, ToolCallContents } from "./ToolCallContents";
import { toolCallOutcome } from "./toolCallOutcome";
import { ToolCallOutcomeLabel } from "./ToolCallOutcomeLabel";

// ToolCallCard は、道具の呼び出し1回である。開くと、入力と結果が出る。
function ToolCallCard({ identified }: { identified: IdentifiedToolCall }) {
  const [open, setOpen] = useState(false);
  const { call } = identified;
  const openable = hasContents(identified);
  return (
    <div className="rounded-inset border border-line bg-card">
      <button type="button" aria-expanded={openable ? open : undefined} disabled={!openable} onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2 px-2.5 py-1.5 text-left">
        <Icon name="chevronRight" className={`size-3.5 shrink-0 text-ink-faint transition-transform ${open ? "rotate-90" : ""} ${openable ? "" : "invisible"}`} />
        <span className="shrink-0 text-xs font-semibold text-ink">{call.name}</span>
        <span className="min-w-0 grow truncate font-mono text-xs text-ink-muted">{call.summary}</span>
        <ToolCallOutcomeLabel outcome={toolCallOutcome(call)} className="text-2xs" />
      </button>
      {open ? <div className="space-y-2 border-t border-line p-2"><ToolCallContents identified={identified} /></div> : null}
    </div>
  );
}

// ranToolsLabel は、終わった呼び出しをまとめた行の文である。失敗したものと、ユーザーが止めたものがあれば、数を添える。
// 英語は1件のときに単数形にするので、文を分ける。
function ranToolsLabel(t: Translate, calls: readonly IdentifiedToolCall[]): string {
  const ran = calls.length === 1 ? t("conversation.toolsRanOne") : t("conversation.toolsRan", { count: calls.length });
  const outcomes = calls.map(({ call }) => toolCallOutcome(call));
  const failed = outcomes.filter((outcome) => outcome === "failed").length;
  const stopped = outcomes.filter((outcome) => outcome === "stopped").length;
  const counts = [
    ...(failed === 0 ? [] : [t("conversation.toolsFailedCount", { count: failed })]),
    ...(stopped === 0 ? [] : [t("conversation.toolsStoppedCount", { count: stopped })]),
  ];
  return counts.length === 0 ? ran : t("conversation.toolsRanWithOutcomes", { ran, outcomes: counts.join(t("conversation.toolNameSeparator")) });
}

// ToolCallGroup は、スマホのチャットで、続けて呼んだ道具を1行にまとめる。押すと中の呼び出しが出る。PC では
// ToolCallRows を使う。
export function ToolCallGroup({ calls }: { calls: readonly IdentifiedToolCall[] }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const pending = calls.some(({ call }) => call.state === "pending");
  const label = pending ? t("conversation.toolsRunning") : ranToolsLabel(t, calls);
  return (
    <div>
      {/* 行の幅いっぱいを押せる所にする。 */}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center justify-between gap-1.5 rounded-md text-left text-ui text-ink-faint hover:text-ink-muted">
        {label}
        <Icon name="chevronRight" className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open ? <div className="mt-1 space-y-2">{calls.map((identified) => <ToolCallCard key={identified.id} identified={identified} />)}</div> : null}
    </div>
  );
}
