import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { IconButton } from "../ui/IconButton";
import { Icon, type IconName } from "../ui/icons";
import type { ConversationView } from "./conversationView";

const viewIcons: Record<ConversationView, IconName> = { terminal: "terminal", split: "splitView", conversation: "chat" };
const viewNames: Record<ConversationView, MessageKey> = {
  terminal: "conversation.viewTerminal",
  split: "conversation.viewSplit",
  conversation: "conversation.viewConversation",
};

// nextConversationView は、ボタンを押すたびに進む次の形を返す。ターミナル、横並び、チャットの順に回る。
// 2つを並べる幅が無いときは、横並びを飛ばす。
export function nextConversationView(view: ConversationView, splitFits: boolean): ConversationView {
  const order: ConversationView[] = splitFits ? ["terminal", "split", "conversation"] : ["terminal", "conversation"];
  return order[(order.indexOf(view) + 1) % order.length] ?? "terminal";
}

// ConversationViewButton は、Claude Code が動いているターミナルの見出しに出す、形の切り替えである。見出しの幅を
// セッションの名前に残すため、ボタン1つにして、押すたびに次の形へ進める。印は今の形を表す。
export function ConversationViewButton({ view, splitFits, mobile, onChange }: {
  view: ConversationView;
  splitFits: boolean;
  mobile: boolean;
  onChange: (view: ConversationView) => void;
}) {
  const t = useTranslate();
  const next = nextConversationView(view, splitFits);
  return (
    <IconButton
      label={t("conversation.viewSwitch", { current: t(viewNames[view]), next: t(viewNames[next]) })}
      size={mobile ? "bar" : "toolbar"}
      tone="faint"
      className="focus:bg-hover"
      data-conversation-view={view}
      onClick={() => onChange(next)}
    >
      <Icon name={viewIcons[view]} className={mobile ? "size-5" : "size-4"} />
    </IconButton>
  );
}
