import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { offlineCoverFor, type OfflineCover } from "./offlineCover";
import type { StreamLink } from "./streamLink";

// OfflineCoverState は、ターミナルを今どう覆うかである。
export type OfflineCoverState = {
  // cover は、覆う理由。つながっているあいだは null。
  cover: OfflineCover | null;
  // restored は、覆っていたターミナルがつながり直した直後かである。知らせが「接続しました」と言い、dismissRestored を呼ぶまで続く。
  restored: boolean;
  // inputMayBeLost は、切れる前か切れているあいだの入力が届いていないかもしれないことである。restored のときだけ真になる。
  inputMayBeLost: boolean;
  dismissRestored: () => void;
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
  const [restored, setRestored] = useState<{ inputMayBeLost: boolean } | null>(null);
  // toldLink は、入力のことをもう伝えたリンク。リンクは次に切れるまで同じものが残るので、そのあいだに SSH の接続だけが
  // 切れてつながり直しても、前の入力のことをまた言わないようにする。
  const toldLink = useRef<StreamLink | null>(null);

  useEffect(() => {
    const justUncovered = wasCovered.current && !covered;
    wasCovered.current = covered;
    if (covered) setRestored(null);
    else if (justUncovered && working) {
      setRestored({ inputMayBeLost: link.phase === "live" && link.inputMayBeLost === true && toldLink.current !== link });
      toldLink.current = link;
    }
  }, [covered, link, working]);

  const dismissRestored = useCallback(() => setRestored(null), []);
  const showsRestored = restored !== null && !covered;
  return { cover, restored: showsRestored, inputMayBeLost: showsRestored && restored.inputMayBeLost, dismissRestored };
}
