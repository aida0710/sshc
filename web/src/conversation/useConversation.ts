import { useCallback, useRef, useState } from "react";
import { usePolling } from "../ui/usePolling";
import type { Conversation } from "./conversationBlocks";
import { withEarlierPart, withNewestPart, type ConversationHistory } from "./conversationHistory";

// conversationPollMs は、会話の記録を確かめ直す間隔である。変わっていなければエンジンは記録を読み直さないので、
// 打った発言が1〜2秒で出る短さにできる。
const conversationPollMs = 1500;

export type ConversationSource = {
  // terminalSessionConversation は、セッションの前面の Claude Code の会話を返す。revision の会話のままなら
  // unchanged で答える。before を渡すと、その位置より前の部分を返す。会話を読めないセッションでは null。
  terminalSessionConversation(id: string, asked?: { revision?: string | undefined; before?: string | undefined }): Promise<Conversation | null>;
  // terminalSessionConversationImage は、会話の項目に付いた画像1枚を返す。
  terminalSessionConversationImage(id: string, imageId: string): Promise<Blob>;
  // attachTerminalSessionConversationImage は、チャットから送る画像を Claude Code と同じマシンのファイルに書き、その場所を返す。
  attachTerminalSessionConversationImage(id: string, image: Blob): Promise<string>;
};

// ReadConversation は、読んだ会話と、それより前を読み足す操作である。
export type ReadConversation = {
  // history は、読んだ会話。まだ読めていないとき、読めないセッションのときは null。
  history: ConversationHistory | null;
  // loadingEarlier は、前の部分を読み足している最中かである。
  loadingEarlier: boolean;
  loadEarlier: () => void;
};

// useConversation は、セッション sessionId の会話を読み続ける。
//
// 読み始めるのは、claudeCodeReported（Claude Code が状態を報告している）になってからである。1度読めたら、
// エンジンが読めないと答えるまで読み続ける。Claude Code が報告をやめても（待機に戻る、報告を消す）、
// 動いているあいだはチャットを出したままにするためである。shown が false（画面に出ていないターミナル）の
// あいだは聞かず、前に読んだ会話を持っておく。
export function useConversation({ api, sessionId, claudeCodeReported, shown }: {
  api: ConversationSource;
  sessionId: string;
  claudeCodeReported: boolean;
  shown: boolean;
}): ReadConversation {
  const [history, setHistory] = useState<ConversationHistory | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  // 読み足しの答えを待つあいだに会話が別のものに替わったら、その答えは捨てる。
  const held = useRef(history);
  held.current = history;

  usePolling(async (isCurrent) => {
    const answer = await api.terminalSessionConversation(sessionId, { revision: history?.revision });
    if (!isCurrent()) return;
    if (answer === null) setHistory(null);
    else if (!answer.unchanged) setHistory((current) => withNewestPart(current, answer));
  }, { intervalMs: conversationPollMs, enabled: shown && (claudeCodeReported || history !== null), immediately: true });

  const loadEarlier = useCallback(() => {
    const asked = held.current;
    if (asked === null || asked.cursor === undefined || loadingEarlier) return;
    setLoadingEarlier(true);
    void api.terminalSessionConversation(sessionId, { before: asked.cursor })
      .then((earlier) => {
        if (earlier === null) return;
        setHistory((current) => current === null || current.cursor !== asked.cursor ? current : withEarlierPart(current, earlier));
      })
      .catch(() => undefined)
      .finally(() => setLoadingEarlier(false));
  }, [api, loadingEarlier, sessionId]);

  return { history, loadingEarlier, loadEarlier };
}
