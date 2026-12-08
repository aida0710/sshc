import { useEffect, useMemo, useRef, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { mobileViewportQuery, navigationRailQuery, useMediaQuery } from "../ui/useMediaQuery";
import { createScreenPreviewStore } from "./screenPreviewStore";
import { activityRowKey, type ActivitySession } from "./sessionActivity";
import { useSessionOverview } from "./useSessionOverview";

// useTerminalScreenOverview は、ターミナルの画面（TerminalScreen）の、スマホのセッションの全体表示を開く手がかりと、
// 縮小画面の置き場を持つ。全体表示はスマホの縦の組み方でだけ開ける。横向きのスマホ（左のレール）と PC には出さない。
export function useTerminalScreenOverview({ runTarget, visible, session, listed, entries, onShowSession }: {
  runTarget: string | null;
  visible: boolean;
  session: TerminalSession | null;
  // listed は、画面が持っているエンジンごとのセッション（バックグラウンドで保持しているエンジンも含む）。
  listed: readonly { runTarget: string | null; sessions: readonly TerminalSession[] }[];
  entries: readonly ActivitySession[];
  onShowSession: (sessionId: string) => void;
}) {
  // 置き場は、この画面と同じだけ生きる。ロックやサインアウトで画面が片付くと、写しも消える。
  const [previews] = useState(createScreenPreviewStore);
  const frame = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLDivElement>(null);
  const phone = useMediaQuery(mobileViewportQuery);
  const phoneOnItsSide = useMediaQuery(navigationRailQuery);
  const portraitPhone = phone && !phoneOnItsSide;
  const sessionsByKey = useMemo(() => new Map(entries.map((entry) => [activityRowKey(entry), entry.session.id])), [entries]);
  const controls = useSessionOverview({
    shownKey: session === null ? null : activityRowKey({ runTarget, session }),
    available: portraitPhone && visible && session !== null,
    frame,
    origin,
    onShow: (key) => {
      const sessionId = sessionsByKey.get(key);
      if (sessionId !== undefined) onShowSession(sessionId);
    },
  });
  // 閉じたセッションの最後の画面は捨てる。残すのは、どれかのエンジンの一覧にまだあるセッションだけ。
  // 一覧は描くたびに作り直されるので、中身が変わったときだけ捨て直すよう、文字列にして比べる。
  const liveKeys = JSON.stringify(listed.flatMap((engine) => engine.sessions.map((listedSession) => activityRowKey({ runTarget: engine.runTarget, session: listedSession }))));
  useEffect(() => {
    previews.keepOnly(new Set(JSON.parse(liveKeys) as string[]));
  }, [liveKeys, previews]);
  return { previews, frame, origin, controls, open: portraitPhone ? controls.open : undefined };
}
