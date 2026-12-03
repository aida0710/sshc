import { useTranslate } from "../i18n/context";
import { Segmented } from "../ui/surface";
import type { ConversationView } from "./conversationView";

// ConversationViewSwitch は、Claude Code が動いているターミナルの見出しに出す、形の切り替えである。
// 2つを並べる幅が無いときは、横並びは出さない。
export function ConversationViewSwitch({ view, splitFits, onChange }: { view: ConversationView; splitFits: boolean; onChange: (view: ConversationView) => void }) {
  const t = useTranslate();
  const options: { value: ConversationView; label: string }[] = [
    { value: "terminal", label: t("conversation.viewTerminal") },
    ...(splitFits ? [{ value: "split" as const, label: t("conversation.viewSplit") }] : []),
    { value: "conversation", label: t("conversation.viewConversation") },
  ];
  return <Segmented label={t("conversation.viewLabel")} value={view} options={options} onChange={onChange} touchCompact />;
}
