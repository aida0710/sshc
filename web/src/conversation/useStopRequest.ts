import { useEffect, useRef, useState } from "react";

// stopConfirmLimitMs は、止める操作を送ってから、止まったことが分かるのを待つ上限である。Claude Code は 0.1 秒ほどで
// 止まって報告する。会話の記録は、知らせが無ければ 1.5 秒ごとに読み直すので、遅い回線でも1、2回は読める長さにする。
const stopConfirmLimitMs = 5000;

// StopEvidence は、止まったことの手掛かりである。
type StopEvidence = {
  // working は、Claude Code が依頼に取り組んでいるかである。
  working: boolean;
  // lastStopMarkId は、会話の最後の、作業を止めた印の番号である。無ければ undefined。
  lastStopMarkId: string | undefined;
  // queued は、順番を待っている発言の数である。
  queued: number;
};

// useStopRequest は、止める操作を送ってから、止まったと分かるまでのあいだを持つ。stopping のあいだは、もう一度止め
// させない。止まった Claude Code は、Esc を続けて2回受け取ると、会話を巻き戻す画面を開くためである（2.1.358 で確認）。
//
// 順番待ちの発言があると、Claude Code は止まってすぐ次の依頼に取り組むので、作業中のまま変わらない。そのときは、止めた
// 印が増えたか、順番待ちが減ったことで決める（止めた印を返さない古い sshc エンジンでは、順番待ちだけで決める）。
// 上限までに分からなければ onUnconfirmed を呼ぶ。Esc をほかの表示（さかのぼった画面や候補の一覧）が受け取ると、
// 作業は止まらない。
export function useStopRequest({ working, lastStopMarkId, queued, onUnconfirmed }: StopEvidence & { onUnconfirmed: () => void }) {
  const [asked, setAsked] = useState<Omit<StopEvidence, "working"> | null>(null);
  const stopping = asked !== null && working && lastStopMarkId === asked.lastStopMarkId && queued >= asked.queued;
  const latestOnUnconfirmed = useRef(onUnconfirmed);
  latestOnUnconfirmed.current = onUnconfirmed;

  useEffect(() => {
    if (!stopping) {
      setAsked(null);
      return;
    }
    const limit = window.setTimeout(() => {
      setAsked(null);
      latestOnUnconfirmed.current();
    }, stopConfirmLimitMs);
    return () => window.clearTimeout(limit);
  }, [stopping]);

  return { stopping, noteStopAsked: () => setAsked({ lastStopMarkId, queued }) };
}
