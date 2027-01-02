import { useContext, useEffect, useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { claudeCodeProgram } from "../conversation/conversationView";
import { useTranslate } from "../i18n/context";
import { Presence } from "../ui/Presence";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useHoverCard, type HoverCardControls, type HoverCardTarget } from "../ui/useHoverCard";
import { activityRowKey, type ActivitySession } from "./sessionActivity";
import { sessionHoverCardContent } from "./sessionHoverCardContent";
import { SessionHoverCard } from "./SessionHoverCard";
import { SessionHoverCardContext } from "./sessionHoverCardContext";
import { SessionNumbersContext } from "./sessionNumbersContext";
import { sessionShowsDestination } from "./sessionStatus";
import { useConversationId } from "./useConversationId";
import { useProgramStatusRecords } from "./useProgramStatusRecords";

// SessionHoverCardLayer は、サイドバーのセッションの行に置いたポインターで出すカードを1枚だけ持つ。行は
// sessionHoverCardContext の手がかりで、どの行に置いたかを知らせる。ワークスペースごとの並びと状態ごとの並びの
// どちらの行も、ここに集める。1枚にまとめるのは、別の行へ移ったときに待たずに替える・ボタンから移ったときは
// 待つ、の決まりを、行をまたいで守るためである。
//
// カードはスマホの組み方では出さない。行に載せられるポインターが無く、行を押すとセッションが開くためである。
export function SessionHoverCardLayer({ runTarget, entries, onSelect, children }: {
  // runTarget は、サイドバーが出しているリモートセッション（null はクライアント）。
  runTarget: string | null;
  // entries は、カードを出せるセッションのすべて。カードは開いているあいだ、ここから今の中身を読む。
  entries: readonly ActivitySession[];
  onSelect: (entry: ActivitySession) => void;
  children: ReactNode;
}) {
  const t = useTranslate();
  const numbers = useContext(SessionNumbersContext);
  const card = useHoverCard();
  const enabled = !useMediaQuery(mobileViewportQuery);
  const rows = useMemo(() => (enabled ? { runTarget, card } : null), [card, enabled, runTarget]);
  const byKey = useMemo(() => new Map(entries.map((entry) => [activityRowKey(entry), entry])), [entries]);
  const shown = enabled ? card.shown : null;
  const entry = shown === null ? undefined : byKey.get(shown.key);
  // セッションが閉じた、ワークスペースを畳んで行が消えた、といったときは、カードを閉じる。
  const lost = shown !== null && (entry === undefined || !shown.anchor.isConnected);
  const { close } = card;
  useEffect(() => {
    if (lost) close();
  }, [close, lost]);
  useDismissOnPageChange(shown, card);

  const visible = shown !== null && entry !== undefined && !lost ? { shown, entry } : null;
  // 待っているあいだから読み始め、カードが出たときに子の記録がそろっているようにする。読むのは、プログラムが OSC 7501
  // で何か言っていて、つながっているセッションだけにする。記録が1つも無ければ、一覧の記録も無いためである。
  const aimed = enabled && card.aimed !== null ? byKey.get(card.aimed) : undefined;
  const readsRecords = aimed !== undefined && aimed.session.programStatus !== undefined && sessionShowsDestination(aimed.session);
  const records = useProgramStatusRecords(readsRecords ? { runTarget: aimed.runTarget, sessionId: aimed.session.id } : null);
  // 会話の番号を持つのは Claude Code だけなので、ほかのプログラムのセッションでは読まない。
  const readsConversationId = readsRecords && aimed.session.programStatus?.app === claudeCodeProgram;
  const conversationId = useConversationId(readsConversationId ? { runTarget: aimed.runTarget, sessionId: aimed.session.id } : null);
  return (
    <SessionHoverCardContext.Provider value={rows}>
      {children}
      {createPortal(
        <Presence>
          {visible === null ? null : (
            <SessionHoverCard
              content={sessionHoverCardContent({ t, entry: visible.entry, sessionNumber: numbers.get(visible.shown.key), records, conversationId })}
              anchor={visible.shown.anchor}
              onPointerEnter={card.keep}
              onPointerLeave={card.leave}
              onSelect={() => {
                card.close();
                onSelect(visible.entry);
              }}
            />
          )}
        </Presence>,
        document.body,
      )}
    </SessionHoverCardContext.Provider>
  );
}

// useDismissOnPageChange は、出ているカードを、Esc、行の並ぶ所のスクロール、窓の大きさの変化で閉じる。行が動いた
// あとのカードは、別の場所を指すためである。ターミナルの出力で進むスクロールでは閉じない。Esc はほかの使い道
// （シェルへ送る、ダイアログを閉じる）を止めない。
function useDismissOnPageChange(shown: HoverCardTarget | null, card: HoverCardControls) {
  const anchor = shown?.anchor ?? null;
  const { dismiss, close } = card;
  useEffect(() => {
    if (anchor === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(anchor)) close();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [anchor, close, dismiss]);
}
