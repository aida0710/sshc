import { Suspense, lazy, useLayoutEffect, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { Spinner } from "../ui/Spinner";
import { awaitedToolCall, conversationBlocks, type Conversation, type ConversationBlock } from "./conversationBlocks";
import { ConversationComposer } from "./ConversationComposer";
import { PendingPromptCard } from "./PendingPromptCard";
import { ToolCallGroup } from "./ToolCalls";

// Markdown を描く部品は、チャットを開いたときにだけ読み込む。
const MarkdownText = lazy(() => import("./MarkdownText"));

// stickToEndPx は、会話の終わりからこの距離までにいれば「終わりを見ている」とみなす長さである。新しい発言が
// 来たとき、終わりを見ている人には追いかけて見せ、さかのぼって読んでいる人の位置は動かさない。
const stickToEndPx = 48;

// ConversationActions は、チャットからターミナルの Claude Code にすることである。
export type ConversationActions = {
  text: string;
  setText: (text: string) => void;
  sendable: boolean;
  placeholder: string | undefined;
  // submit は、入力欄の文を送る。
  submit: () => void;
  // sendCommand は、スラッシュコマンドを送る。
  sendCommand: (command: string, options: { opensMenu: boolean }) => void;
  stop: () => void;
  cycleMode: () => void;
  allow: () => void;
  deny: () => void;
  chooseOption: (index: number) => void;
  showTerminal: () => void;
};

function Block({ block, grouped }: { block: ConversationBlock; grouped: boolean }) {
  if (block.kind === "tools") return <ToolCallGroup calls={block.calls} grouped={grouped} />;
  if (block.kind === "prompt") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-select-fill px-3 py-2 text-ui leading-5 text-ink">{block.text}</div>
      </div>
    );
  }
  return (
    <div className="space-y-2 break-words text-ui leading-[22px] text-ink mobile-layout:text-base mobile-layout:leading-7">
      <Suspense fallback={<p className="whitespace-pre-wrap">{block.text}</p>}>
        <MarkdownText text={block.text} />
      </Suspense>
    </div>
  );
}

// ConversationPanel は、ターミナルで動く Claude Code の会話を、チャットの形で出す板である。
export function ConversationPanel({ conversation, programStatus, mobile, enterSends, actions }: {
  conversation: Conversation;
  // programStatus は、Claude Code が報告した今の状態である。
  programStatus: TerminalSession["programStatus"];
  mobile: boolean;
  enterSends: boolean;
  actions: ConversationActions;
}) {
  const t = useTranslate();
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const working = programStatus?.state === "working";
  const blocked = programStatus?.state === "blocked";

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [conversation.revision, working, blocked]);

  // Claude Code は、モードを発言のときにだけ記録に書く。ボタンで切り替えたあと、次の発言までは、記録の名前は
  // 切り替える前のものなので出さない。
  const lastPrompt = conversation.entries.filter((entry) => entry.kind === "prompt").at(-1)?.id ?? "";
  const [modeCycledAfter, setModeCycledAfter] = useState<string | null>(null);
  const knownMode = modeCycledAfter === lastPrompt ? undefined : conversation.permissionMode;

  const awaited = blocked ? awaitedToolCall(conversation.entries) : null;
  // 返事を待っている呼び出しは、下のカードが言う。同じことを道具の行でも言わない。
  const blocks = conversationBlocks(awaited === null ? conversation.entries : conversation.entries.slice(0, -1));
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div ref={scroller} className="min-h-0 grow overflow-y-auto p-3"
        onScroll={(event) => {
          const element = event.currentTarget;
          atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight <= stickToEndPx;
        }}>
        <div role="log" aria-label={t("conversation.log")} className="mx-auto max-w-3xl space-y-3">
          {conversation.earlier ? <p className="text-center text-xs text-ink-faint">{t("conversation.earlierInTerminal")}</p> : null}
          {blocks.length === 0 ? <p className="text-center text-xs text-ink-faint">{t("conversation.empty")}</p> : null}
          {blocks.map((block) => <Block key={block.id} block={block} grouped={mobile} />)}
          {blocked ? (
            <PendingPromptCard
              kind={programStatus?.kind}
              call={awaited}
              message={programStatus?.message ?? ""}
              onAllow={actions.allow}
              onDeny={actions.deny}
              onChoose={actions.chooseOption}
              onShowTerminal={actions.showTerminal}
            />
          ) : null}
          {working ? (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <Spinner className="size-3" />
              <span>{t("terminal.programStatusWorking")}</span>
            </div>
          ) : null}
        </div>
      </div>
      <ConversationComposer
        text={actions.text}
        sendable={actions.sendable}
        placeholder={actions.placeholder}
        enterSends={enterSends}
        working={working}
        awaiting={blocked ? (programStatus?.kind === "question" ? "question" : "other") : null}
        model={conversation.model}
        effort={conversation.effort}
        permissionMode={knownMode}
        onChange={actions.setText}
        onSubmit={actions.submit}
        onStop={actions.stop}
        onSendCommand={actions.sendCommand}
        onCycleMode={() => {
          setModeCycledAfter(lastPrompt);
          actions.cycleMode();
        }}
      />
    </div>
  );
}
