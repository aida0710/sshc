import { useCallback, useRef, useState } from "react";
import { blobDataURL } from "../ui/blobDataURL";
import type { ConversationImageLoader } from "./ConversationImages";
import type { TerminalSession } from "../api/terminalSessions";
import type { KeyBarKey } from "../keybar/keySequences";
import type { TerminalComposerState } from "../terminal/useTerminalComposer";
import type { ConversationHistory } from "./conversationHistory";
import type { ConversationActions } from "./ConversationPanel";
import { claudeCodeProgram, shownConversationView, type ConversationView } from "./conversationView";
import { useConversation, type ConversationSource } from "./useConversation";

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
export function useTerminalConversation({ api, session, shown, splitFits, defaultView, composer, sendInput, sendPaste, sendKey }: {
  api: ConversationSource;
  session: TerminalSession;
  // shown は、このターミナルが画面に出ているかである。後ろに隠して持っているものと、Terminal の画面を離れて
  // いるあいだは、会話を聞かない。
  shown: boolean;
  // splitFits は、ターミナルとチャットを横に並べる幅があるかである。
  splitFits: boolean;
  // defaultView は、設定で選んだ、Claude Code を開いたときの形である。
  defaultView: ConversationView;
  composer: TerminalComposerState;
  // sendInput は打ったものとして、sendPaste は貼り付けとして、sendKey はキーとして送る。
  sendInput: (text: string) => void;
  sendPaste: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
}): TerminalConversation {
  const connected = session.state === "connected";
  const read = useConversation({
    api,
    sessionId: session.id,
    claudeCodeReported: connected && session.programStatus?.app === claudeCodeProgram,
    shown: shown && connected,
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
  // chosen は、このターミナルでユーザーが選んだ形である。選ぶまでは設定の形を使う。
  const [chosen, setChosen] = useState<ConversationView | null>(null);
  const view = conversation === null ? "terminal" : shownConversationView(chosen ?? defaultView, splitFits);

  const actions: ConversationActions = {
    text: composer.text,
    setText: composer.setText,
    sendable: composer.sendable,
    placeholder: composer.placeholder,
    submit: composer.submit,
    sendCommand(command, { opensMenu }) {
      sendPaste(command);
      sendInput("\r");
      if (opensMenu) setChosen("terminal");
    },
    stop: () => sendKey({ key: "Escape" }),
    // Claude Code の許可の確認は、1番目の選択肢が「はい」である。Esc は確認を取り消し、呼び出しを断る。
    allow: () => sendInput("1"),
    deny: () => sendKey({ key: "Escape" }),
    // 問いは1番目の選択肢を選んだ状態で出る。番号のキーに頼らず、下へ移ってから決める。
    chooseOption(index) {
      for (let moved = 0; moved < index; moved += 1) sendKey({ key: "ArrowDown" });
      sendKey({ key: "Enter" });
    },
    showTerminal: () => setChosen("terminal"),
  };
  return { conversation, loadingEarlier: read.loadingEarlier, loadEarlier: read.loadEarlier, loadImage, view, setView: setChosen, actions };
}
