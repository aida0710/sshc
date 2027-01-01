import { useCallback, useEffect, useRef, useState } from "react";
import { usePageVisible } from "../ui/usePageVisible";
import { usePolling } from "../ui/usePolling";
import type { Conversation } from "./conversationBlocks";
import { startsPastHeld, withEarlierPart, withNewestPart, withPartBefore, type ConversationHistory } from "./conversationHistory";

// conversationPollMs は、エンジンが会話の変化を知らせないときに、会話の記録を確かめ直す間隔である。変わって
// いなければエンジンは記録を読み直さないので、打った発言が1〜2秒で出る短さにできる。
const conversationPollMs = 1500;

export type ConversationSource = {
  // terminalSessionConversation は、セッションの前面の Claude Code の会話を返す。revision の会話のままなら
  // unchanged で答える。before を渡すと、その位置より前の部分を返す。会話を読めないセッションでは null。エンジンに
  // 聞けなかったときは失敗する。
  terminalSessionConversation(id: string, asked?: { revision?: string | undefined; before?: string | undefined }): Promise<Conversation | null>;
  // terminalSessionConversationImage は、会話の項目に付いた画像1枚を返す。
  terminalSessionConversationImage(id: string, imageId: string): Promise<Blob>;
  // attachTerminalSessionConversationImage は、Claude Code に渡す画像を Claude Code と同じマシンのファイルに書き、その場所を返す。
  // 前面に Claude Code がいなければ null。
  attachTerminalSessionConversationImage(id: string, image: Blob): Promise<string | null>;
};

// ConversationNotices は、会話が変わったことの、エンジンからの知らせである（ターミナルのストリームで届く）。
export type ConversationNotices = {
  // watch は、知らせを onChanged で受け取り始める。返す関数でやめる。watched は、エンジンが会話の記録を見ていて、
  // 次に変わったときも知らせられるかである。
  watch: (onChanged: (watched: boolean) => void) => () => void;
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
// あいだは聞かず、前に読んだ会話を持っておく。エンジンに聞けないあいだ（回線が切れているなど）も持っておき、つながれば
// 同じ所から続けて読める。
//
// 読んでいるあいだは、エンジンに会話の変化を知らせてもらい、知らせが来たときに読み直す。エンジンが記録を見て
// いないあいだ（記録がまだ無い、知らせない古いエンジン、ストリームが切れている）は、決まった間隔で聞き直す。
// ページが隠れているあいだは知らせを頼まない。エンジンは頼まれているあいだ記録を見張り続けるので、裏に回した
// タブがその手間を残さないためである。間隔の聞き直しも、ページが隠れているあいだは止まる（usePolling）。
export function useConversation({ api, sessionId, claudeCodeReported, shown, notices }: {
  api: ConversationSource;
  sessionId: string;
  claudeCodeReported: boolean;
  shown: boolean;
  // notices は、描画のたびに作り直さないものを渡す。
  notices: ConversationNotices;
}): ReadConversation {
  const [history, setHistory] = useState<ConversationHistory | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  // watched は、最後の知らせで、エンジンが会話の記録を見ていると言ったかである。
  const [watched, setWatched] = useState(false);
  // 読み足しの答えを待つあいだに会話が別のものに替わったら、その答えは捨てる。
  const held = useRef(history);
  held.current = history;
  const reading = shown && (claudeCodeReported || history !== null);
  const pageVisible = usePageVisible();
  const watching = reading && pageVisible;

  // readPartBefore は、終わりの部分 newest に、そのすぐ前の部分を読んで足す。持っている会話との抜けを埋めるためで、
  // 足してもつながらなければ、別の会話か、間が空くほど進んだ会話なので、それより前は読まない。前の部分を読めなければ、
  // 届いた発言は出せるように、newest だけを返す。
  const readPartBefore = async (newest: Conversation): Promise<Conversation> => {
    if (newest.cursor === undefined) return newest;
    const before = await api.terminalSessionConversation(sessionId, { before: newest.cursor }).catch(() => null);
    return before === null ? newest : withPartBefore(newest, before);
  };

  const readNewest = async (isCurrent: () => boolean) => {
    const answer = await api.terminalSessionConversation(sessionId, { revision: held.current?.revision });
    if (!isCurrent()) return;
    if (answer === null) {
      setHistory(null);
      return;
    }
    if (answer.unchanged) return;
    const newest = startsPastHeld(held.current, answer) ? await readPartBefore(answer) : answer;
    if (isCurrent()) setHistory((current) => withNewestPart(current, newest));
  };
  const latestReadNewest = useRef(readNewest);
  latestReadNewest.current = readNewest;

  usePolling(readNewest, { intervalMs: conversationPollMs, enabled: reading && !watched, immediately: true });

  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    // 読み直しは1つずつにする。読んでいるあいだに来た知らせは、読み終えてからもう1度だけ読み直す。
    let inFlight = false;
    let again = false;
    const readOnNotice = () => {
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      void latestReadNewest.current(() => !stopped).catch(() => undefined).finally(() => {
        inFlight = false;
        if (!again || stopped) return;
        again = false;
        readOnNotice();
      });
    };
    const stopWatching = notices.watch((nowWatched) => {
      setWatched(nowWatched);
      readOnNotice();
    });
    return () => {
      stopped = true;
      stopWatching();
      setWatched(false);
    };
  }, [watching, notices]);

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
