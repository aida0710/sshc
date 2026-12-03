import { Suspense, lazy, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { Spinner } from "../ui/Spinner";
import { useElementHeight } from "../ui/useElementHeight";
import { awaitedToolCall, conversationBlocks, type Conversation, type ConversationBlock } from "./conversationBlocks";
import { ConversationComposer } from "./ConversationComposer";
import { PendingPromptCard } from "./PendingPromptCard";
import { ToolCallGroup } from "./ToolCalls";

// Markdown を描く部品は、チャットを開いたときにだけ読み込む。
const MarkdownText = lazy(() => import("./MarkdownText"));

// stickToEndPx は、会話の終わりからこの距離までにいれば「終わりを見ている」とみなす長さである。新しい発言が
// 来たとき、終わりを見ている人には追いかけて見せ、さかのぼって読んでいる人の位置は動かさない。
const stickToEndPx = 48;

// ConversationBackground は、チャットの後ろに出す、ターミナルの背景の画像である。
export type ConversationBackground = {
  imageURL: string;
  // tint は、ターミナルで画像に重ねる地の濃さ（0〜100）である。
  tint: number;
};

// minimumConversationVeil は、チャットで画像に重ねる地の濃さの下限（%）である。ターミナルの文字はマスごとに地を
// 持てるが、チャットの文は画像のすぐ上に載るので、ターミナルより濃くしないと読めない。
const minimumConversationVeil = 78;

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
export function ConversationPanel({ conversation, programStatus, mobile, enterSends, background, actions }: {
  conversation: Conversation;
  // programStatus は、Claude Code が報告した今の状態である。
  programStatus: TerminalSession["programStatus"];
  mobile: boolean;
  enterSends: boolean;
  // background は、後ろに薄く出すターミナルの背景の画像である。出さないときは undefined。
  background?: ConversationBackground | undefined;
  actions: ConversationActions;
}) {
  const t = useTranslate();
  const scroller = useRef<HTMLDivElement>(null);
  const composerFrame = useRef<HTMLDivElement>(null);
  // 入力欄は会話の上に浮かせ、会話は入力欄の裏まで流す。最後の発言を入力欄の上まで送れるよう、会話の終わりに
  // 入力欄の高さぶんの余白を取る。
  const composerHeight = useElementHeight(composerFrame);
  // 会話の高さは、発言が増えたときのほかに、Markdown の部品を読み終えて描き直したときにも変わる。
  const log = useRef<HTMLDivElement>(null);
  const logHeight = useElementHeight(log);
  const atEnd = useRef(true);
  const working = programStatus?.state === "working";
  const blocked = programStatus?.state === "blocked";

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [conversation.revision, working, blocked, composerHeight, logHeight]);

  // Claude Code は、モードを発言のときにだけ記録に書く。ボタンで切り替えたあと、次の発言までは、記録の名前は
  // 切り替える前のものなので出さない。
  const lastPrompt = conversation.entries.filter((entry) => entry.kind === "prompt").at(-1)?.id ?? "";
  const [modeCycledAfter, setModeCycledAfter] = useState<string | null>(null);
  const knownMode = modeCycledAfter === lastPrompt ? undefined : conversation.permissionMode;

  const awaited = blocked ? awaitedToolCall(conversation.entries) : null;
  // 返事を待っている呼び出しは、下のカードが言う。同じことを道具の行でも言わない。
  const blocks = conversationBlocks(awaited === null ? conversation.entries : conversation.entries.slice(0, -1));
  return (
    <div className="relative h-full min-h-0 bg-canvas"
      {...(background === undefined ? {} : {
        "data-conversation-background": "",
        style: { "--ui-term-image": `url("${background.imageURL}")`, "--conversation-veil": String(Math.max(background.tint, minimumConversationVeil)) } as CSSProperties,
      })}>
      {/* 会話の高さが変わったとき、ブラウザに位置を合わせ直させない（overflow-anchor）。合わせ直しはスクロールの
          知らせを出し、終わりを見ていた人を「さかのぼっている」と取り違える。終わりを追うのは下の effect だけにする。 */}
      <div ref={scroller} className="absolute inset-0 overflow-y-auto p-3 [overflow-anchor:none]" style={{ paddingBottom: composerHeight }}
        onScroll={(event) => {
          const element = event.currentTarget;
          atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight <= stickToEndPx;
        }}>
        <div ref={log} role="log" aria-label={t("conversation.log")} className="mx-auto max-w-3xl space-y-3">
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
      {/* 入力欄の左右と上の余白は、裏の会話を押せるように、クリックを受けない。 */}
      <div ref={composerFrame} className="pointer-events-none absolute inset-x-0 bottom-0">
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
    </div>
  );
}
