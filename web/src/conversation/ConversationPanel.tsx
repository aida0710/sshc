import { defaultStack } from "../ui/monospaceFonts";
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { programStateLabel } from "../terminal/programStatus";
import { onlyShellsStillRun } from "../terminal/settledProgramStatus";
import { Button, Notice } from "../ui/surface";
import { Presence } from "../ui/Presence";
import { toastVisibleMs } from "../ui/toastContext";
import { FloatNotice } from "../ui/FloatNotice";
import { useElementHeight } from "../ui/useElementHeight";
import { claudeCodeAwaitsAnswer } from "./claudeCodeAwaitsAnswer";
import type { PermissionScreenSubject } from "./claudeCodePermissionScreen";
import type { ConversationBackground } from "./conversationBackground";
import { AnsweredQuestions } from "./AnsweredQuestions";
import { BackgroundWorkPill } from "./BackgroundWorkPill";
import { awaitedToolCall, conversationBlocks, isStopMark, type ConversationBlock, type ConversationEntry, type ConversationQuestion, type ConversationToolCall } from "./conversationBlocks";
import type { ConversationHistory } from "./conversationHistory";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationImages } from "./ConversationImages";
import { ConversationMarkdown } from "./ConversationMarkdown";
import { conversationLookVariables, standardConversationLook, type ConversationLook } from "./conversationLook";
import { PendingPromptCard } from "./PendingPromptCard";
import { useConversationFontZoom } from "./useConversationFontZoom";
import { answersOneAtOnce } from "./questionAnswerSteps";
import type { TerminalScreen } from "./terminalScreen";
import { TurnProgress } from "./TurnProgress";
import type { AttachedImage } from "./useAttachedImages";
import { useClaudeCodeTurn } from "./useClaudeCodeTurn";
import type { PermissionOptions } from "./usePermissionChoices";
import type { QuestionPageControl } from "./useQuestionPage";
import type { QuestionAnswers } from "./useQuestionAnswers";
import { StoppedMark } from "./StoppedMark";
import { ToLatestButton, type LatestNews } from "./ToLatestButton";
import { ToolCallRows } from "./ToolCallRows";
import { ToolCallGroup } from "./ToolCalls";
import { useNewEntries } from "./useNewEntries";
import { useShownQuestion } from "./useShownQuestion";
import { useStopRequest } from "./useStopRequest";
import { useTurnStart } from "./useTurnStart";

// stickToEndPx は、会話の終わりからこの距離までにいれば「終わりを見ている」とみなす長さである。新しい発言が
// 来たとき、終わりを見ている人には追いかけて見せ、さかのぼって読んでいる人の位置は動かさない。
const stickToEndPx = 48;

// autoLoadEarlierPx は、会話の始めからこの距離までさかのぼったら、前の部分を読み足す長さである。始めに着く少し
// 手前で読み始め、読み込みの待ちを短くする。
const autoLoadEarlierPx = 120;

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
  // questionAnswers は、いくつもの問い・いくつも選べる問いの答えを選び、送る。
  questionAnswers: QuestionAnswers;
  // sendCommand は、スラッシュコマンドを送る。
  sendCommand: (command: string, options: { opensMenu: boolean }) => void;
  stop: () => void;
  // reportStopUnconfirmed は、止める操作を送っても、止まったと分からなかったことを知らせる。
  reportStopUnconfirmed: () => void;
  allow: () => void;
  deny: () => void;
  // permissionOptions は、ターミナルの許可の確認に出ている選択肢の文である。読めないと分かったら、［許可］［拒否］で
  // 答えてもらう。choosePermissionOption は index 番目（0 から）の選択肢で答え、choosingPermissionOption はその最中かである。
  permissionOptions: PermissionOptions;
  // permissionScreenSubject は、ターミナルの許可の確認の、何を許可するのかを書いた所である。会話の記録に呼び出しが無い
  // あいだ、代わりに出す。
  permissionScreenSubject: PermissionScreenSubject | null;
  // questionPage は、ターミナルに出ている、いくつもの問いの1ページと、その操作である。会話の記録に呼び出しが無いあいだ使う。
  questionPage: QuestionPageControl;
  choosingPermissionOption: boolean;
  choosePermissionOption: (index: number) => void;
  // chooseOption は、1つの問いから1つ選ぶ形の問いに、index 番目（0 から）の選択肢 label で答える。
  chooseOption: (index: number, label: string) => void;
  showTerminal: () => void;
};

// conversationEndGapPx は、会話の終わり（最後の発言や作業中の表示）と入力欄の間に足す余白（px）である。入力欄の
// 枠の上の余白（6px）だけでは、終わりまで送ったとき、最後のものが入力欄にくっついて見える。
const conversationEndGapPx = 14;

// 自分の発言の吹き出しの文の大きさ・行の高さ・字体は、プリセットで選んだチャットの見た目（conversationLook.ts）が板に
// 置く CSS 変数で決める。Claude の返事は ConversationMarkdown が同じように決める。
const promptText = "text-(length:--conversation-text-size) leading-(--conversation-prompt-line-height) font-(family-name:--conversation-font)";
// 吹き出しの形。スマホは字が大きいので、余白と角丸を一段大きくする。
const promptBubble = (mobile: boolean) => `max-w-[85%] whitespace-pre-wrap break-words ${mobile ? "rounded-card px-3.5 py-2.5" : "rounded-lg px-3 py-2"} ${promptText}`;

// Block は、会話のまとまり1つである。isNew は、チャットを見ているあいだに足された項目かで、PC では短い動きで出す
// （index.css の .sshc-arrive）。返事は、段落ごとに上から順に出す。
function Block({ block, mobile, isNew }: { block: ConversationBlock; mobile: boolean; isNew: (id: string) => boolean }) {
  if (block.kind === "tools") return mobile ? <ToolCallGroup calls={block.calls} /> : <ToolCallRows calls={block.calls} isNew={isNew} />;
  const arrives = !mobile && isNew(block.id);
  if (block.kind === "answers") return <AnsweredQuestions questions={block.questions} />;
  // 会話の区画（role="log"）が読み上げるので、知らせの枠からは読み上げさせない。
  if (block.kind === "error") return <Notice tone="danger" live={false}><ConversationMarkdown text={block.text} /></Notice>;
  if (block.kind === "stopped") return <StoppedMark />;
  if (block.kind === "prompt") {
    return (
      <div className={`flex flex-col items-end gap-1.5 ${arrives ? "sshc-arrive" : ""}`}>
        <ConversationImages images={block.images} align="end" />
        {block.text === "" ? null : <div className={`${promptBubble(mobile)} bg-select-fill text-ink`}>{block.text}</div>}
      </div>
    );
  }
  return (
    <ConversationMarkdown text={block.text} arrivesByParagraph={arrives} />
  );
}

// showsEnd は、会話の終わりが見えているかである。ほかの画面やセッションを見せているあいだ、チャットは高さ 0 のまま残る。
// それを終わりが見えていると数えると、戻ったときに読んでいた位置を失う。
// 知らせを出さない呼び手（notice を渡さない）は、時間が来たことも受け取らない。
function ignoreNoticeExpiry() {}

function showsEnd(scroller: HTMLElement): boolean {
  return scroller.clientHeight > 0 && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= stickToEndPx;
}

// replyArrivedAfter は、entryId の発言より後ろに、Claude の返事があるかである。道具の呼び出しは数えない。作業中は
// 続けて増えるので、印が返事の届いたことを表さなくなる。
function replyArrivedAfter(entries: readonly ConversationEntry[], entryId: string): boolean {
  return entries.slice(entries.findIndex((entry) => entry.id === entryId) + 1).some((entry) => entry.kind === "reply");
}

// unrecordedQuestionCall は、会話の記録にまだ無い問いを、記録から読んだ呼び出しと同じ形にする。
function unrecordedQuestionCall(question: ConversationQuestion): ConversationToolCall {
  return { name: "AskUserQuestion", summary: "", detail: "", detailKind: "plain", output: "", state: "pending", questions: [question] };
}

// ConversationPanel は、ターミナルで動く Claude Code の会話を、チャットの形で出す板である。
export function ConversationPanel({ conversation, loadingEarlier, onLoadEarlier, autoLoadEarlier = true, programStatus, mainProgramStatus, screen, offline = false, mobile, enterSends, background, look: settingsLook = standardConversationLook, terminalFontStack = defaultStack, notice = "", onNoticeExpire = ignoreNoticeExpiry, composerField, focusComposerField, topInset = 0, actions }: {
  conversation: ConversationHistory;
  // loadingEarlier は、前の部分を読み足している最中かである。onLoadEarlier は、読み足す。
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  // autoLoadEarlier は、始めの側までさかのぼったとき、ボタンを押さなくても前の部分を読み足すかである。
  autoLoadEarlier?: boolean;
  // programStatus は、Claude Code が報告した今の状態である。バックグラウンドで動かしたコマンドやエージェントの状態も
  // 含めて、いちばん急ぎのものが入る。
  programStatus: TerminalSession["programStatus"];
  // mainProgramStatus は、Claude Code 自身の状態である。バックグラウンドのものは、ユーザーを待っているときだけ含む。
  mainProgramStatus: TerminalSession["mainProgramStatus"];
  // screen は、このセッションのターミナルの画面である。会話の記録にまだ無い、作業の進み具合を読む。
  screen?: TerminalScreen | undefined;
  // offline は、ターミナルの入出力が切れているかである。会話は読めるまま薄く残し、届かない操作は受けない。
  offline?: boolean;
  mobile: boolean;
  enterSends: boolean;
  // background は、後ろに出す画像と地の色である。どちらも無いときは undefined。
  background?: ConversationBackground | undefined;
  // look は、プリセットで選んだチャットの見た目である。terminalFontStack は、ターミナルが描くフォントの並びで、look が
  // ターミナルと同じフォントを選んだときに使う。
  look?: ConversationLook;
  terminalFontStack?: string;
  // notice は、入力欄の上に出す短い知らせ（チャットからの操作ができなかったことなど）である。無ければ ""。
  // 読める長さだけ出したら onNoticeExpire を呼ぶので、呼び手が notice を "" にする。
  notice?: string;
  onNoticeExpire?: () => void;
  // composerField は、チャットの入力欄を入れる ref である。
  composerField: RefObject<HTMLTextAreaElement | null>;
  // focusComposerField は、カードで答えるボタンや、止めるボタンを押したあとに呼ぶ。押したボタンは消えるので、フォーカスを
  // 入力欄へ移してもらう。
  focusComposerField: () => void;
  // topInset は、呼び手が板の上の端に重ねているもの（ユーザーに尋ねるカード）の高さ（px）である。会話はその下から始め、
  // 許可のカードを後ろに隠さない。
  topInset?: number;
  actions: ConversationActions;
}) {
  const t = useTranslate();
  const panel = useRef<HTMLDivElement>(null);
  const look = useConversationFontZoom({ panel, look: settingsLook, mobile });
  const scroller = useRef<HTMLDivElement>(null);
  const composerFrame = useRef<HTMLDivElement>(null);
  // 入力欄は会話の上に浮かせ、会話は入力欄の裏まで流す。最後の発言を入力欄の上まで送れるよう、会話の終わりに
  // 入力欄の高さぶんの余白を取る。
  const composerHeight = useElementHeight(composerFrame);
  // 会話の高さは、発言が増えたときのほかに、Markdown の部品を読み終えて描き直したときにも変わる。
  const log = useRef<HTMLDivElement>(null);
  const logHeight = useElementHeight(log);
  // 会話の区画は、スマホでキーボードが出ると縮む。縮んでもスクロールの位置は変わらないので、終わりを見ていた人の
  // 最後の発言がキーボードの側に隠れる。区画の高さが変わったときも、終わりへ送り直す。
  const scrollerHeight = useElementHeight(scroller);
  const atEnd = useRef(true);
  // readBackFrom は、終わりを離れたときの最後の発言である。終わりを見ているあいだは null。
  const [readBackFrom, setReadBackFrom] = useState<string | null>(null);
  // 前のスクロールのときの位置と高さ。ユーザーがさかのぼったのかを見分けるのに使う。
  const lastScrollPlace = useRef<{ top: number; contentHeight: number; height: number } | null>(null);
  // 前の部分を読み足すと、会話は始めの側へ伸びる。読んでいた発言が動かないよう、伸びた分だけ送る。
  const heightBeforeEarlier = useRef<number | null>(null);
  const firstEntry = conversation.entries[0]?.id;
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || heightBeforeEarlier.current === null) return;
    element.scrollTop += element.scrollHeight - heightBeforeEarlier.current;
    heightBeforeEarlier.current = null;
  }, [firstEntry]);

  // 上の端に重ねたものが出たり消えたりして区画の上の端が動いても、さかのぼって読んでいる発言は動かさない。
  const lastTopInset = useRef(topInset);
  useLayoutEffect(() => {
    const moved = topInset - lastTopInset.current;
    lastTopInset.current = topInset;
    if (scroller.current !== null && !atEnd.current) scroller.current.scrollTop += moved;
  }, [topInset]);

  function loadEarlier() {
    // 読み足すのは前を読みたいときなので、終わりを追うのをやめる。
    atEnd.current = false;
    heightBeforeEarlier.current = scroller.current?.scrollHeight ?? null;
    onLoadEarlier();
  }
  function showLatest() {
    atEnd.current = true;
    setReadBackFrom(null);
    if (scroller.current !== null) scroller.current.scrollTop = scroller.current.scrollHeight;
  }
  function actThenType(act: () => void) {
    act();
    focusComposerField();
  }
  // 切れているあいだは、作業が続いているかが分からず、止めることもできない。
  const reportsWork = !offline && mainProgramStatus?.state === "working";
  const turn = useClaudeCodeTurn(reportsWork ? screen : undefined);
  // 返事を終えるか止められたあとも、バックグラウンドのものが残っているあいだ、Claude Code 自身が作業中と報告し続ける。
  // 止めるものが無く、送った文は順番を待たないので、作業中として扱わない。シェルだけが残っていることは報告の文で、
  // エージェントが残っていることは画面で分かる。
  const waitsForBackground = onlyShellsStillRun(mainProgramStatus) || turn?.kind === "background";
  const working = reportsWork && !waitsForBackground;
  const blocked = programStatus?.state === "blocked";
  // Claude Code を止めたあとも、バックグラウンドのものは作業中と報告し続ける。
  const backgroundWork = !offline && !working && programStatus?.state === "working";
  const turnStartedAt = useTurnStart({ working, waitsForBackground, reportedAt: mainProgramStatus?.changedAt ?? "" });
  const stopRequest = useStopRequest({
    working, lastStopMarkId: conversation.entries.filter(isStopMark).at(-1)?.id, queued: conversation.queued.length,
    onUnconfirmed: actions.reportStopUnconfirmed,
  });
  function stopWork() {
    stopRequest.noteStopAsked();
    actThenType(actions.stop);
  }
  const awaitsAnswer = claudeCodeAwaitsAnswer(programStatus);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    // 会話が短いものに替わるか、キーボードが閉じて区画が広がると、スクロールせずに終わりが見えることがある。
    if (showsEnd(element)) {
      atEnd.current = true;
      setReadBackFrom(null);
    }
    if (atEnd.current) element.scrollTop = element.scrollHeight;
  }, [conversation.revision, working, backgroundWork, blocked, composerHeight, logHeight, scrollerHeight, topInset]);

  // 返事を待っている呼び出しは、会話の最後の項目である。問いの答えは、この項目ごとに持つ。
  const lastEntry = conversation.entries.at(-1);
  const lastEntryId = lastEntry?.id ?? "";
  const latestNews: LatestNews = blocked && programStatus !== undefined
    ? { kind: "asking", waitingFor: programStateLabel(t, programStatus) }
    : readBackFrom !== null && replyArrivedAfter(conversation.entries, readBackFrom) ? { kind: "reply" } : null;
  const awaited = awaitsAnswer ? awaitedToolCall(conversation.entries, programStatus?.message ?? "") : null;
  const shownQuestion = useShownQuestion(screen, !offline && awaited === null && programStatus?.kind === "question" ? programStatus.message ?? null : null);
  // askedKey は、返事を待っているものを見分ける。記録に無いものは、最後の項目が変わらないまま替わるので、報告の文も使う。
  const askedKey = awaited === null ? `${lastEntryId}\n${programStatus?.message ?? ""}` : lastEntryId;
  const askedCall = awaited ?? (shownQuestion === null ? null : unrecordedQuestionCall(shownQuestion));
  // 入力欄から書いた文が答えになるのは、1つの問いから1つ選ぶ形だけである。ほかの問いと、何を待っているかが
  // 決まらないときは、入力欄からは送らない。
  const typedAnswerTaken = programStatus?.kind === "question" && askedCall?.questions !== undefined && answersOneAtOnce(askedCall.questions);
  // 返事を待っている呼び出しは、下のカードが言う。同じことを道具の行でも言わない。
  const blocks = conversationBlocks(awaited === null ? conversation.entries : conversation.entries.slice(0, -1));
  const isNew = useNewEntries(conversation.entries.map(({ id }) => id));
  const image = background?.imageURL ?? null;
  const canvasColor = background?.color ?? null;
  const lookVariables = conversationLookVariables({ look, mobile, terminalFontStack });
  const style = {
    ...lookVariables,
    ...(image === null ? {} : { "--ui-term-image": `url("${image}")`, "--conversation-veil": String(background?.tint) }),
    ...(canvasColor === null ? {} : { "--conversation-canvas": canvasColor }),
  } as CSSProperties;
  return (
    <div ref={panel} className="relative h-full min-h-0 bg-conversation-ground" style={style}
      {...(image === null ? {} : { "data-conversation-background": "" })} {...(canvasColor === null ? {} : { "data-conversation-canvas": "" })}>
      {/* 会話の高さが変わったとき、ブラウザに位置を合わせ直させない（overflow-anchor）。合わせ直しは
          終わりを見ていた人の位置を途中で止める。終わりを追うのは上の effect だけにする。
          終わりの余白は transition-none で移さない。動きを減らす設定の規則（index.css）は、どの要素の値も 0.01ms かけて
          移すので、余白が次の描画まで前の高さのままになり、effect が入力欄の高さぶん手前までしか送れない。 */}
      <div ref={scroller} className={`absolute inset-0 overflow-y-auto py-3 transition-none [overflow-anchor:none] ${mobile ? "px-4.5" : "px-3"}`} style={{ top: topInset, paddingBottom: composerHeight + conversationEndGapPx }}
        onScroll={(event) => {
          const element = event.currentTarget;
          // 終わりを追うのをやめるのも、前の部分を読み足すのも、ユーザーがさかのぼったときだけにする。終わりへ送り直した
          // ときや、区画や会話の高さが変わって位置が動いたとき（キーボード、サイドバー、新しい発言）もスクロールは
          // 起きるので、高さが前のスクロールから変わらず、位置だけが始めの側へ動いたものを、ユーザーがさかのぼったと読む。
          // 知らせは送ったあとで遅れて届き、それまでに会話が伸びていることもあるので、終わりから離れたことでは決めない。
          const place = { top: element.scrollTop, contentHeight: element.scrollHeight, height: element.clientHeight };
          const before = lastScrollPlace.current;
          lastScrollPlace.current = place;
          const scrolledBack = before !== null && before.contentHeight === place.contentHeight && before.height === place.height && place.top < before.top;
          if (showsEnd(element)) atEnd.current = true;
          else if (scrolledBack) atEnd.current = false;
          setReadBackFrom((from) => atEnd.current ? null : from ?? lastEntryId);
          const canLoadEarlier = conversation.earlier && conversation.cursor !== undefined && !loadingEarlier;
          if (autoLoadEarlier && canLoadEarlier && scrolledBack && place.top <= autoLoadEarlierPx) loadEarlier();
        }}>
        {/* アプリの言葉は選べないようにしてある（index.css の body）。会話の言葉は写したいものなので選べるようにし、
            中のボタンだけは、長押しで名前が選ばれないよう選べないままにする。 */}
        <div ref={log} role="log" aria-label={t("conversation.log")} {...(offline ? { "data-offline": "" } : {})} className="sshc-conversation-dimmable mx-auto max-w-(--conversation-width) space-y-(--conversation-message-gap) select-text [&_:is(button,summary,label,[role=button])]:select-none">
          {!conversation.earlier ? null : conversation.cursor === undefined
            ? <p className="text-center text-xs text-ink-faint">{t("conversation.earlierInTerminal")}</p>
            : (
              <div className="flex justify-center">
                <Button small busy={loadingEarlier} busyLabel={t("busy.loading")} onClick={loadEarlier}>{t("conversation.loadEarlier")}</Button>
              </div>
            )}
          {blocks.length === 0 ? <p className="text-center text-xs text-ink-faint">{t("conversation.empty")}</p> : null}
          {blocks.map((block) => <Block key={block.id} block={block} mobile={mobile} isNew={isNew} />)}
          {blocked ? (
            // 切れているあいだに押した答えは、Claude Code に届かずに消える。カードは残し、押せなくする。
            <div inert={offline}>
              <PendingPromptCard
                // 問いが替わったら、ボタンを作り直す。前の問いで押したボタンのフォーカスが残ると、続けて押した Enter が
                // 次の問いへの答えになる。
                key={askedKey}
                kind={programStatus?.kind}
                call={askedCall}
                // 認証のエラーが会話の終わりに出ていれば、同じことをカードで重ねて言わない。
                message={programStatus?.kind === "auth" && lastEntry?.apiError === true ? "" : programStatus?.message ?? ""}
                onAllow={() => actThenType(actions.allow)}
                onDeny={() => actThenType(actions.deny)}
                permissionOptions={actions.permissionOptions}
                permissionScreenSubject={actions.permissionScreenSubject}
                questionPage={actions.questionPage}
                choosingPermissionOption={actions.choosingPermissionOption}
                onChoosePermissionOption={(index) => actThenType(() => actions.choosePermissionOption(index))}
                onChoose={(index, label) => actThenType(() => actions.chooseOption(index, label))}
                answersDraft={actions.questionAnswers.draftOf(askedKey)}
                onChooseAnswers={(chosen) => actions.questionAnswers.choose(askedKey, chosen)}
                onSendAnswers={() => actThenType(() => void actions.questionAnswers.send(askedKey, askedCall?.questions ?? []))}
                onShowTerminal={actions.showTerminal}
              />
            </div>
          ) : null}
          {working ? (
            <TurnProgress turn={turn} stopping={stopRequest.stopping} startedAt={turnStartedAt} replyOnRecord={conversation.entries.at(-1)?.kind === "reply"} />
          ) : null}
          {/* 発言ではないので、作業中の表示と同じだけ、前の発言と入力欄から離す。 */}
          {backgroundWork ? <div className="py-1"><BackgroundWorkPill /></div> : null}
          {conversation.queued.map((prompt, index) => (
            // 順番を待っている発言。Claude Code がまだ受け取っていないので、薄く出す。
            <div key={index} className="flex flex-col items-end gap-0.5">
              <div className={`${promptBubble(mobile)} border border-dashed border-control-line text-ink-muted`}>{prompt}</div>
              <span className="text-2xs text-ink-faint">{t("conversation.queued")}</span>
            </div>
          ))}
          {conversation.queued.length === 0 || !working ? null : (
            // 作業を止めると、Claude Code は順番待ちの発言をすぐ次の依頼として受け取る（2.1.334 で確認）。
            <div className="flex justify-end">
              <Button small disabled={stopRequest.stopping} onClick={stopWork}>{t("conversation.sendQueuedNow")}</Button>
            </div>
          )}
        </div>
      </div>
      {/* 入力欄の左右と上の余白は、裏の会話を押せるように、クリックを受けない。 */}
      <div ref={composerFrame} className="pointer-events-none absolute inset-x-0 bottom-0">
      {/* 知らせと、終わりへ戻るボタンは、入力欄の枠の外の上に置く。枠の高さは会話の終わりの余白に使うので、これらで変えない。 */}
      <div className="absolute inset-x-0 bottom-full flex flex-col items-center gap-2 px-3 pb-2">
        <Presence>
          {notice === "" ? null : <FloatNotice role="status" visibleMs={toastVisibleMs} turn={notice} onDismiss={onNoticeExpire}>{notice}</FloatNotice>}
        </Presence>
        <Presence>
          {readBackFrom === null ? null : <ToLatestButton news={latestNews} onPress={() => actThenType(showLatest)} />}
        </Presence>
      </div>
      <ConversationComposer
        field={composerField}
        text={actions.text}
        sendable={actions.sendable}
        placeholder={actions.placeholder}
        enterSends={enterSends}
        working={working}
        awaiting={awaitsAnswer ? (typedAnswerTaken ? "question" : "other") : null}
        images={actions.attachedImages}
        handingOverImages={actions.handingOverImages}
        onAttachImages={actions.attachImages}
        onRemoveImage={actions.removeAttachedImage}
        onChange={actions.setText}
        onSubmit={actions.submit}
        stopping={stopRequest.stopping}
        onStop={stopWork}
        onSendCommand={actions.sendCommand}
        fieldTextSize={lookVariables["--conversation-composer-text-size"]}
      />
      </div>
    </div>
  );
}
