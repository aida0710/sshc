import { useState } from "react";
import { usePolling } from "../ui/usePolling";
import type { Conversation } from "./conversationBlocks";

// conversationPollMs は、会話の記録を確かめ直す間隔である。変わっていなければエンジンは記録を読み直さないので、
// 打った発言が1〜2秒で出る短さにできる。
const conversationPollMs = 1500;

export type ConversationSource = {
  // terminalSessionConversation は、セッションの前面の Claude Code の会話を返す。revision の会話のままなら
  // unchanged で答える。会話を読めないセッションでは null。
  terminalSessionConversation(id: string, revision?: string): Promise<Conversation | null>;
};

// useConversation は、セッション sessionId の会話を読み続ける。まだ読めていないとき、読めないセッションのときは
// null を返す。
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
}): Conversation | null {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  usePolling(async (isCurrent) => {
    const answer = await api.terminalSessionConversation(sessionId, conversation?.revision);
    if (!isCurrent()) return;
    if (answer === null) setConversation(null);
    else if (!answer.unchanged) setConversation(answer);
  }, { intervalMs: conversationPollMs, enabled: shown && (claudeCodeReported || conversation !== null), immediately: true });
  return conversation;
}
