import { useEffect, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { offlineCoverFor, type OfflineCover } from "./offlineCover";
import type { StreamLink } from "./streamLink";

// 「接続しました」を出しておく時間。済んだことは出し続けない。読める長さだけ出して消す。
const restoredShownMs = 1_400;

// OfflineCoverState は、ターミナルを今どう覆うかである。
export type OfflineCoverState = {
  // cover は、覆う理由。つながっているあいだは null。
  cover: OfflineCover | null;
  // restored は、覆っていたターミナルがつながり直した直後かである。知らせが「接続しました」と言って消える。
  restored: boolean;
};

function sameCover(left: OfflineCover | null, right: OfflineCover | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

// useOfflineCover は、ターミナルを覆う理由と、つながり直した直後かを返す。覆う理由は、前に描いたときの理由からも
// 決まる（offlineCoverFor の previous）ので、描くたびに持ち越す。
export function useOfflineCover(session: TerminalSession, link: StreamLink): OfflineCoverState {
  const [shown, setShown] = useState<OfflineCover | null>(() => offlineCoverFor(session, link));
  const cover = offlineCoverFor(session, link, shown);
  // 描いている途中で前の理由を替える。effect で替えると、1回だけ覆わない形で描いてしまう。
  if (!sameCover(cover, shown)) setShown(cover);
  const covered = cover !== null;
  // つながり直したと言うのは、覆っていたターミナルが動いているセッションへ戻ったときだけ。終わったセッションや、
  // 答えを待ち始めた再接続は、つながり直していない。
  const working = session.state === "connected" && link.phase === "live";
  const wasCovered = useRef(covered);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const justUncovered = wasCovered.current && !covered;
    wasCovered.current = covered;
    if (covered) setRestored(false);
    else if (justUncovered && working) setRestored(true);
  }, [covered, working]);

  // 消すまでの時間は、出したときから数える。出ているあいだに working が変わっても（［ターミナルを再読み込み］で
  // つなぎ直すあいだなど）、数え続ける。
  useEffect(() => {
    if (!restored) return;
    const timer = window.setTimeout(() => setRestored(false), restoredShownMs);
    return () => window.clearTimeout(timer);
  }, [restored]);

  return { cover, restored: restored && !covered };
}
