import { Suspense, lazy, useLayoutEffect, useRef, type CSSProperties } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Spinner } from "../ui/Spinner";
import { Button } from "../ui/surface";
import { useElementHeight } from "../ui/useElementHeight";
import { awaitedToolCall, conversationBlocks, type ConversationBlock } from "./conversationBlocks";
import type { ConversationHistory } from "./conversationHistory";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationImages } from "./ConversationImages";
import { modelName } from "./modelName";
import { PendingPromptCard } from "./PendingPromptCard";
import { answersOneAtOnce, type ConversationQuestion } from "./questionAnswerSteps";
import type { AttachedImage } from "./useAttachedImages";
import { ToolCallGroup } from "./ToolCalls";

// Markdown を描く部品は、チャットを開いたときにだけ読み込む。
const MarkdownText = lazy(() => import("./MarkdownText"));

// stickToEndPx は、会話の終わりからこの距離までにいれば「終わりを見ている」とみなす長さである。新しい発言が
// 来たとき、終わりを見ている人には追いかけて見せ、さかのぼって読んでいる人の位置は動かさない。
const stickToEndPx = 48;

// ConversationBackground は、チャットの後ろに出す、ターミナルの背景の画像である。
export type ConversationBackground = {
  imageURL: string;
  // tint は、画像に重ねる地の濃さ（0〜100）である。
  tint: number;
};

// ConversationActions は、チャットからターミナルの Claude Code にすることである。
export type ConversationActions = {
  text: string;
  setText: (text: string) => void;
  sendable: boolean;
  placeholder: string | undefined;
  // submit は、入力欄の文と、付けた画像を送る。
  submit: () => void;
  // attachedImages は、入力欄に付けた、まだ送っていない画像である。
  attachedImages: readonly AttachedImage[];
  attachImages: (images: readonly Blob[]) => void;
  removeAttachedImage: (id: number) => void;
  // handingOverImages は、付けた画像を Claude Code に渡している最中かである。
  handingOverImages: boolean;
  // answerQuestions は、いくつもの問い・いくつも選べる問いに、問いごとの選んだ選択肢の位置で答える。
  answerQuestions: (questions: readonly ConversationQuestion[], answers: number[][]) => void;
  // answeringQuestions は、その答えを送っている最中かである。
  answeringQuestions: boolean;
  // sendCommand は、スラッシュコマンドを送る。
  sendCommand: (command: string, options: { opensMenu: boolean }) => void;
  stop: () => void;
  allow: () => void;
  deny: () => void;
  chooseOption: (index: number) => void;
  showTerminal: () => void;
};

// permissionModeNames は、Claude Code のモードの名前（記録に書かれる言い方）と、画面に出す名前である。
// ここに無いモードは、Claude Code の言い方のまま出す。
const permissionModeNames: Record<string, MessageKey> = {
  default: "conversation.modeDefault",
  acceptEdits: "conversation.modeAcceptEdits",
  plan: "conversation.modePlan",
  auto: "conversation.modeAuto",
  bypassPermissions: "conversation.modeBypassPermissions",
};

function Block({ block, grouped }: { block: ConversationBlock; grouped: boolean }) {
  if (block.kind === "tools") return <ToolCallGroup calls={block.calls} grouped={grouped} />;
  if (block.kind === "prompt") {
    return (
      <div className="flex flex-col items-end gap-1.5">
        <ConversationImages images={block.images} align="end" />
        {block.text === "" ? null : <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-select-fill px-3 py-2 text-ui leading-5 text-ink">{block.text}</div>}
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
export function ConversationPanel({ conversation, loadingEarlier, onLoadEarlier, programStatus, mobile, enterSends, background, actions }: {
  conversation: ConversationHistory;
  // loadingEarlier は、前の部分を読み足している最中かである。onLoadEarlier は、読み足す。
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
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
  // 前の部分を読み足すと、会話は始めの側へ伸びる。読んでいた発言が動かないよう、伸びた分だけ送る。
  const heightBeforeEarlier = useRef<number | null>(null);
  const firstEntry = conversation.entries[0]?.id;
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || heightBeforeEarlier.current === null) return;
    element.scrollTop += element.scrollHeight - heightBeforeEarlier.current;
    heightBeforeEarlier.current = null;
  }, [firstEntry]);

  function loadEarlier() {
    // 読み足すのは前を読みたいときなので、終わりを追うのをやめる。
    atEnd.current = false;
    heightBeforeEarlier.current = scroller.current?.scrollHeight ?? null;
    onLoadEarlier();
  }
  const working = programStatus?.state === "working";
  const blocked = programStatus?.state === "blocked";

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [conversation.revision, working, blocked, composerHeight, logHeight]);

  const awaited = blocked ? awaitedToolCall(conversation.entries) : null;
  // 入力欄から書いた文が答えになるのは、1つの問いから1つ選ぶ形だけである。ほかの問いと、何を待っているかが
  // 決まらないときは、入力欄からは送らない。
  const typedAnswerTaken = programStatus?.kind === "question" && awaited?.questions !== undefined && answersOneAtOnce(awaited.questions);
  const mode = conversation.permissionMode === undefined ? undefined : permissionModeNames[conversation.permissionMode];
  const settings = [
    conversation.model === undefined ? "" : modelName(conversation.model),
    conversation.effort ?? "",
    mode === undefined ? (conversation.permissionMode ?? "") : t(mode),
  ].filter((setting) => setting !== "");
  // 返事を待っている呼び出しは、下のカードが言う。同じことを道具の行でも言わない。
  const blocks = conversationBlocks(awaited === null ? conversation.entries : conversation.entries.slice(0, -1));
  return (
    <div className="relative h-full min-h-0 bg-canvas"
      {...(background === undefined ? {} : {
        "data-conversation-background": "",
        style: { "--ui-term-image": `url("${background.imageURL}")`, "--conversation-veil": String(background.tint) } as CSSProperties,
      })}>
      {/* 会話の高さが変わったとき、ブラウザに位置を合わせ直させない（overflow-anchor）。合わせ直しはスクロールの
          知らせを出し、終わりを見ていた人を「さかのぼっている」と取り違える。終わりを追うのは下の effect だけにする。 */}
      <div ref={scroller} className="absolute inset-0 overflow-y-auto p-3 [overflow-anchor:none]" style={{ paddingBottom: composerHeight }}
        onScroll={(event) => {
          const element = event.currentTarget;
          atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight <= stickToEndPx;
        }}>
        <div ref={log} role="log" aria-label={t("conversation.log")} className="mx-auto max-w-3xl space-y-3">
          {!conversation.earlier ? null : conversation.cursor === undefined
            ? <p className="text-center text-xs text-ink-faint">{t("conversation.earlierInTerminal")}</p>
            : (
              <div className="flex justify-center">
                <Button small busy={loadingEarlier} busyLabel={t("busy.loading")} onClick={loadEarlier}>{t("conversation.loadEarlier")}</Button>
              </div>
            )}
          {blocks.length === 0 ? <p className="text-center text-xs text-ink-faint">{t("conversation.empty")}</p> : null}
          {blocks.map((block) => <Block key={block.id} block={block} grouped={mobile} />)}
          {blocked ? (
            <PendingPromptCard
              // 問いが替わったら、選んだ答えと、送ったことの記憶を持ち越さない。
              key={conversation.entries.at(-1)?.id}
              kind={programStatus?.kind}
              call={awaited}
              message={programStatus?.message ?? ""}
              onAllow={actions.allow}
              onDeny={actions.deny}
              answering={actions.answeringQuestions}
              onChoose={actions.chooseOption}
              onAnswer={(answers) => actions.answerQuestions(awaited?.questions ?? [], answers)}
              onShowTerminal={actions.showTerminal}
            />
          ) : null}
          {working ? (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <Spinner className="size-3" />
              <span>{t("terminal.programStatusWorking")}</span>
            </div>
          ) : null}
          {conversation.queued.map((prompt, index) => (
            // 順番を待っている発言。Claude Code がまだ受け取っていないので、薄く出す。
            <div key={index} className="flex flex-col items-end gap-0.5">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg border border-dashed border-control-line px-3 py-2 text-ui leading-5 text-ink-muted">{prompt}</div>
              <span className="text-2xs text-ink-faint">{t("conversation.queued")}</span>
            </div>
          ))}
          {conversation.queued.length === 0 || !working ? null : (
            // 作業を止めると、Claude Code は順番待ちの発言をすぐ次の依頼として受け取る（2.1.334 で確認）。
            <div className="flex justify-end">
              <Button small onClick={actions.stop}>{t("conversation.sendQueuedNow")}</Button>
            </div>
          )}
          {settings.length === 0 ? null : (
            // モデルとモードは、会話の終わりに小さく出すだけにする。入力欄は欄と送信だけに保つ（ユーザーの判断、
            // 2026-12-03）。変えるのは、/model と、ターミナルの Shift+Tab である。
            <p className="text-center text-2xs text-ink-faint"><span className="sr-only">{t("conversation.settings")}: </span>{settings.join(" · ")}</p>
          )}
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
        awaiting={blocked ? (typedAnswerTaken ? "question" : "other") : null}
        images={actions.attachedImages}
        handingOverImages={actions.handingOverImages}
        onAttachImages={actions.attachImages}
        onRemoveImage={actions.removeAttachedImage}
        onChange={actions.setText}
        onSubmit={actions.submit}
        onStop={actions.stop}
        onSendCommand={actions.sendCommand}
      />
      </div>
    </div>
  );
}
