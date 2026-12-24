import { useState } from "react";
import { useTranslate, type Translate } from "../i18n/context";
import { Icon } from "../ui/icons";
import type { ConversationImage, ConversationToolCall, IdentifiedToolCall } from "./conversationBlocks";
import { ConversationImages } from "./ConversationImages";
import { ProposedPlan } from "./ProposedPlan";
import { ToolCallDetail } from "./ToolCallDetail";

const outputBlock = "max-h-56 overflow-auto rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg";

// ToolCallCard は、道具の呼び出し1回である。開くと、入力と結果が出る。
function ToolCallCard({ call, images }: { call: ConversationToolCall; images: readonly ConversationImage[] }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const openable = call.detail !== "" || call.output !== "" || call.plan !== undefined || images.length > 0;
  const outcome = call.state === "errored" ? t("conversation.toolErrored") : call.state === "pending" ? t("conversation.toolPending") : "";
  return (
    <div className="rounded-inset border border-line bg-card">
      <button type="button" aria-expanded={openable ? open : undefined} disabled={!openable} onClick={() => setOpen(!open)}
        className="flex min-h-8 w-full items-center gap-2 px-2.5 py-1.5 text-left mobile-layout:min-h-11">
        <Icon name="chevronRight" className={`size-3.5 shrink-0 text-ink-faint transition-transform ${open ? "rotate-90" : ""} ${openable ? "" : "invisible"}`} />
        <span className="shrink-0 text-xs font-semibold text-ink">{call.name}</span>
        <span className="min-w-0 grow truncate font-mono text-xs text-ink-muted">{call.summary}</span>
        {outcome === "" ? null : <span className={`shrink-0 text-2xs ${call.state === "errored" ? "text-danger" : "text-ink-faint"}`}>{outcome}</span>}
      </button>
      {open ? (
        <div className="space-y-2 border-t border-line p-2">
          {call.plan === undefined ? null : <ProposedPlan plan={call.plan} />}
          {call.detail === "" ? null : <ToolCallDetail detail={call.detail} kind={call.detailKind} className={outputBlock} />}
          {call.output === "" ? null : <pre className={outputBlock}>{call.output}</pre>}
          {/* 結果の画像は、呼び出しを開いたときにだけ取りに行く。 */}
          <ConversationImages images={images} />
        </div>
      ) : null}
    </div>
  );
}

// ranToolsLabel は、終わった呼び出しをまとめた行の文である。英語は1件のときに単数形にするので、文を分ける。
function ranToolsLabel(t: Translate, count: number, errored: number): string {
  if (errored === 0) return count === 1 ? t("conversation.toolsRanOne") : t("conversation.toolsRan", { count });
  return count === 1 ? t("conversation.toolsRanWithErrorsOne") : t("conversation.toolsRanWithErrors", { count, errored });
}

// ToolCallGroup は、続けて呼んだ道具である。grouped なら1行にまとめ、押すと中の呼び出しが出る。
export function ToolCallGroup({ calls, grouped }: { calls: IdentifiedToolCall[]; grouped: boolean }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const cards = calls.map(({ id, call, images }) => <ToolCallCard key={id} call={call} images={images} />);
  if (!grouped) return <>{cards}</>;
  const errored = calls.filter(({ call }) => call.state === "errored").length;
  const pending = calls.some(({ call }) => call.state === "pending");
  const label = pending ? t("conversation.toolsRunning") : ranToolsLabel(t, calls.length, errored);
  return (
    <div>
      {/* 行の幅いっぱいを押せる所にする。 */}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center justify-between gap-1.5 rounded-md text-left text-ui text-ink-faint hover:text-ink-muted">
        {label}
        <Icon name="chevronRight" className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open ? <div className="mt-1 space-y-2">{cards}</div> : null}
    </div>
  );
}
