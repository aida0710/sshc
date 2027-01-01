import { useCallback, useRef, useState } from "react";
import { blobDataURL } from "../ui/blobDataURL";
import type { ConversationImageLoader } from "./ConversationImages";
import type { TerminalSession } from "../api/terminalSessions";
import type { KeyBarKey } from "../keybar/keySequences";
import type { TerminalComposerState } from "../terminal/useTerminalComposer";
import { isStopMark } from "./conversationBlocks";
import type { ConversationHistory } from "./conversationHistory";
import type { ConversationActions } from "./ConversationPanel";
import { claudeCodeAwaitsAnswer } from "./claudeCodeAwaitsAnswer";
import { claudeCodeInputHasDraft } from "./claudeCodeInputDraft";
import { isClaudeCodeMenuShown } from "./claudeCodeMenuScreen";
import { closeFileMention } from "./claudeCodeFileMention";
import { claudeCodeProgram, shownConversationView, type ConversationView } from "./conversationView";
import type { SentPrompt } from "./returnedPrompt";
import { saveConversationView } from "./savedConversationView";
import { opensMenuByName } from "./slashCommands";
import { useTranslate } from "../i18n/context";
import type { TerminalScreen } from "./terminalScreen";
import { useAttachedImages } from "./useAttachedImages";
import { usePermissionChoices } from "./usePermissionChoices";
import { useConversation, type ConversationNotices, type ConversationSource } from "./useConversation";
import { useOptionAnswer } from "./useOptionAnswer";
import { useQuestionAnswers } from "./useQuestionAnswers";
import { useQuestionPage } from "./useQuestionPage";
import { useStoppedPrompt } from "./useStoppedPrompt";

// menuOpenLimitMs は、コマンドを送ってから、Claude Code がメニューを開くのを待つ上限である。メニューは1秒もかからずに
// 開く。開かないコマンドでは、この長さを過ぎたら見るのをやめる。
const menuOpenLimitMs = 3000;

// TerminalConversation は、ターミナル1つの、チャットの表示の状態である。
export type TerminalConversation = {
  // conversation は、前面の Claude Code の会話である。読めないあいだは null で、チャットは出せない。
  conversation: ConversationHistory | null;
  // loadingEarlier は、前の部分を読み足している最中かである。
  loadingEarlier: boolean;
  loadEarlier: () => void;
  // loadImage は、会話の項目に付いた画像を、描ける URL にして返す。
  loadImage: ConversationImageLoader;
  // view は、いま出している形である。会話を読めないあいだは terminal。
  view: ConversationView;
  setView: (view: ConversationView) => void;
  actions: ConversationActions;
};

// useTerminalConversation は、セッションで動く Claude Code の会話を読み、チャットからの操作をターミナルへの
// 入力にする。Claude Code はターミナルで動いたままなので、どの操作も、ターミナルで打つのと同じことをする。
export function useTerminalConversation({ api, session, shown, splitFits, chosenView, composer, screen, conversationNotices, sendInput, sendPaste, sendKey, notice }: {
  api: ConversationSource;
  session: TerminalSession;
  // shown は、このターミナルが画面に出ているかである。後ろに隠して持っているものと、Terminal の画面を離れて
  // いるあいだは、会話を聞かない。
  shown: boolean;
  // splitFits は、ターミナルとチャットを横に並べる幅があるかである。
  splitFits: boolean;
  // chosenView は、設定にある、選んだ表示である。見出しのボタンで選ぶと、設定が変わる。
  chosenView: ConversationView;
  composer: TerminalComposerState;
  // screen は、このセッションのターミナルの画面である。Claude Code がキーや貼り付けを受け取ったことを確かめる。
  screen: TerminalScreen;
  // conversationNotices は、会話が変わったことの、エンジンからの知らせである。描画のたびに作り直さない。
  conversationNotices: ConversationNotices;
  // sendInput は打ったものとして、sendPaste は貼り付けとして、sendKey はキーとして送る。
  sendInput: (text: string) => void;
  sendPaste: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
  // notice は、チャットからの操作ができなかったことを、ターミナルの知らせに出す。
  notice: (message: string) => void;
}): TerminalConversation {
  const t = useTranslate();
  const connected = session.state === "connected";
  const read = useConversation({
    api,
    sessionId: session.id,
    claudeCodeReported: connected && session.programStatus?.app === claudeCodeProgram,
    shown: shown && connected,
    notices: conversationNotices,
  });
  // 切れたセッションの会話は、もう送れないので出さない。
  const conversation = connected ? read.history : null;
  // 1度読んだ画像は持っておく。チャットを出し直すたびに取り直さない。
  const loadedImages = useRef(new Map<string, Promise<string>>());
  const sessionId = session.id;
  const loadImage = useCallback<ConversationImageLoader>((imageId) => {
    const loaded = loadedImages.current.get(imageId) ?? api.terminalSessionConversationImage(sessionId, imageId).then(blobDataURL);
    loadedImages.current.set(imageId, loaded);
    // 読めなかった画像は、次に出すときに取り直す。
    loaded.catch(() => loadedImages.current.delete(imageId));
    return loaded;
  }, [api, sessionId]);
  // 表示は、どのターミナルにも同じもの（設定の chosenView）を使う。answeringInTerminal は、このターミナルだけを
  // 一時的にターミナルに戻していることである（Claude Code がターミナルにメニューを開いた、ターミナルで答える）。
  // 次に見出しのボタンで表示を選ぶまで続く。
  const [answeringInTerminal, setAnsweringInTerminal] = useState(false);
  const view = conversation === null || answeringInTerminal ? "terminal" : shownConversationView(chosenView, splitFits);
  const setView = useCallback((next: ConversationView) => {
    setAnsweringInTerminal(false);
    saveConversationView(next);
  }, []);

  const programStatus = session.programStatus;
  // askedQuestionVersion は、問いを出していると報告した状態の記録の番号である。出していなければ null。
  const askedQuestionVersion = connected && programStatus?.state === "blocked" && programStatus.kind === "question" ? programStatus.version : null;
  function askToAnswerInTerminal(reason: "conversation.answerNotSent" | "conversation.answersStuck") {
    notice(t(reason));
    setAnsweringInTerminal(true);
  }
  const chooseOption = useOptionAnswer({ screen, sendKey, askedVersion: askedQuestionVersion, onStuck: () => askToAnswerInTerminal("conversation.answerNotSent") });
  const questionAnswers = useQuestionAnswers({ screen, sendInput, sendKey, onStuck: () => askToAnswerInTerminal("conversation.answersStuck") });
  const attached = useAttachedImages({
    attach: (image) => api.attachTerminalSessionConversationImage(sessionId, image),
    screen,
    sendPaste,
    onProblem: (problem) => notice(t(problem === "too-large" ? "conversation.imageTooLarge" : "conversation.imageNotSent")),
  });

  const permissionChoices = usePermissionChoices({
    screen,
    askedVersion: connected && programStatus?.state === "blocked" && programStatus.kind === "permission" ? programStatus.version : null,
    sendInput,
    onStillOpen: () => setAnsweringInTerminal(true),
  });

  const questionPage = useQuestionPage({ screen, asking: askedQuestionVersion !== null, sendInput, sendKey });

  // terminalInputClear は、ターミナルの Claude Code の入力欄に、送っていない文が無いかを確かめる。チャットの文は貼り付けと
  // Enter で送るので、ターミナルで打ちかけた文があると、その後ろにつながって一緒に送られる。あれば送らずに知らせる。
  // 確認や問いへの返事を待っているあいだは、送った文を確認や問いが受け取り、入力欄には入らないので確かめない。
  function terminalInputClear(): boolean {
    if (claudeCodeAwaitsAnswer(programStatus) || !claudeCodeInputHasDraft(screen.shownCells())) return true;
    notice(t("conversation.terminalDraft"));
    return false;
  }

  const stoppedPrompt = useStoppedPrompt({
    screen,
    field: {
      empty: composer.text === "" && attached.images.length === 0,
      restore(prompt) {
        composer.setText(prompt.text);
        attached.add(prompt.images);
      },
    },
    sendInput,
    sendKey,
  });

  // showTerminalForMenu は、入力欄に打って送る command が Claude Code のメニューを開くなら、ターミナルに切り替える。
  // メニューはチャットに描けず、開いたまま次の文を送ると、メニューがそれを受け取る。画面を見始めてから送れるよう、
  // 送る前に呼ぶ。
  function showTerminalForMenu(command: string) {
    if (opensMenuByName(command)) {
      setAnsweringInTerminal(true);
      return;
    }
    void screen.redrawn(menuOpenLimitMs, () => isClaudeCodeMenuShown(screen.shownCells()))
      .then((opened) => { if (opened) setAnsweringInTerminal(true); });
  }

  // submitWithImages は、付けた画像を Claude Code に渡してから、入力欄の文を送る。送れないあいだは、画像を
  // 渡さずに、送れない理由を知らせてもらう。打ちかけの文は、画像を渡す前に確かめる。渡した画像の印も入力欄に入るため
  // である。最後の語が `@ファイル` の文は、ファイルの候補を閉じてから送る。
  async function submitWithImages() {
    if (composer.sendable && !terminalInputClear()) return;
    const prompt = { text: composer.text, images: attached.images.map((image) => image.contents) };
    if (attached.images.length > 0 && composer.sendable && !(await attached.handOver())) return;
    if (composer.sendable) {
      stoppedPrompt.remember(prompt);
      if (prompt.text.startsWith("/") && !claudeCodeAwaitsAnswer(programStatus)) showTerminalForMenu(prompt.text);
    }
    composer.submit(closeFileMention(prompt.text));
  }

  const actions: ConversationActions = {
    text: composer.text,
    setText: composer.setText,
    sendable: composer.sendable,
    placeholder: composer.placeholder,
    submit: () => void submitWithImages(),
    attachedImages: attached.images,
    attachImages: attached.add,
    removeAttachedImage: attached.remove,
    handingOverImages: attached.handingOver,
    questionAnswers,
    sendCommand(command, { opensMenu }) {
      if (!terminalInputClear()) return;
      stoppedPrompt.remember({ text: command, images: [] });
      sendPaste(command);
      sendInput("\r");
      if (opensMenu) setAnsweringInTerminal(true);
    },
    stop: () => void stoppedPrompt.stop(lastPromptOnRecord(conversation)),
    reportStopUnconfirmed: () => notice(t("conversation.stopUnconfirmed")),
    // Claude Code の許可の確認は、1番目の選択肢が「はい」である。Esc は確認を取り消し、呼び出しを断る。
    allow: () => sendInput("1"),
    deny: () => sendKey({ key: "Escape" }),
    questionPage,
    permissionOptions: permissionChoices.options,
    permissionScreenSubject: permissionChoices.subject,
    choosingPermissionOption: permissionChoices.choosing,
    choosePermissionOption: permissionChoices.choose,
    chooseOption,
    showTerminal: () => setAnsweringInTerminal(true),
  };
  return { conversation, loadingEarlier: read.loadingEarlier, loadEarlier: read.loadEarlier, loadImage, view, setView, actions };
}

// lastPromptOnRecord は、会話の記録の最後の発言である。画像は記録から戻せないので、画像の付いた発言は返さない。
function lastPromptOnRecord(conversation: ConversationHistory | null): SentPrompt | null {
  const prompt = conversation?.entries.filter((entry) => entry.kind === "prompt" && !isStopMark(entry)).at(-1);
  if (prompt?.text === undefined || (prompt.images ?? []).length > 0) return null;
  return { text: prompt.text, images: [] };
}
