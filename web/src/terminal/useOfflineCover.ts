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

// useOfflineCover は、ターミナルを覆う理由と、つながり直した直後かを返す。
export function useOfflineCover(session: TerminalSession, link: StreamLink): OfflineCoverState {
  const cover = offlineCoverFor(session, link);
  const covered = cover !== null;
  // つながり直したと言うのは、覆っていたターミナルが動いているセッションへ戻ったときだけ。終わったセッションや、
  // 答えを待ち始めた再接続は、つながり直していない。
  const working = session.state === "connected" && link.phase === "live";
  const wasCovered = useRef(covered);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    const justUncovered = wasCovered.current && !covered;
    wasCovered.current = covered;
    if (covered) {
      setRestored(false);
      return;
    }
    if (!justUncovered || !working) return;
    setRestored(true);
    const timer = window.setTimeout(() => setRestored(false), restoredShownMs);
    return () => window.clearTimeout(timer);
  }, [covered, working]);

  return { cover, restored: restored && !covered };
}
