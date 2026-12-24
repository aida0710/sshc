import type { IdentifiedToolCall } from "./conversationBlocks";
import { ConversationImages } from "./ConversationImages";
import { ProposedPlan } from "./ProposedPlan";
import { ToolCallDetail } from "./ToolCallDetail";

const outputBlock = "max-h-56 overflow-auto rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg";

// hasContents は、開いて見せるもの（計画、入力、結果、画像）があるかである。
export function hasContents({ call, images }: IdentifiedToolCall): boolean {
  return call.detail !== "" || call.output !== "" || call.plan !== undefined || images.length > 0;
}

// ToolCallContents は、道具の呼び出しを開いたときに見せる、計画・入力・結果である。結果の画像は、開いたときに取りに行く。
export function ToolCallContents({ identified: { call, images } }: { identified: IdentifiedToolCall }) {
  return (
    <>
      {call.plan === undefined ? null : <ProposedPlan plan={call.plan} />}
      {call.detail === "" ? null : <ToolCallDetail detail={call.detail} kind={call.detailKind} className={outputBlock} />}
      {call.output === "" ? null : <pre className={outputBlock}>{call.output}</pre>}
      <ConversationImages images={images} />
    </>
  );
}
