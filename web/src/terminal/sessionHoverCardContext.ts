import { createContext, useContext, type FocusEvent, type PointerEvent } from "react";
import { isDismissibleLayerOpen } from "../ui/useDismissibleLayer";
import type { HoverCardControls } from "../ui/useHoverCard";
import { activityRowKey } from "./sessionActivity";

// 行の中で、カードを出さないところ（［…］や［×］のボタン）に付ける属性。ポインターが乗ったらカードを閉じる。
const hoverCardQuietAttribute = "data-hover-card-quiet";
export const hoverCardQuietProps = { [hoverCardQuietAttribute]: "" } as const;

export type SessionHoverCardRowProps = {
  onPointerOver: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
};

// SessionHoverCardRows は、サイドバーのセッションの行に、カードを出す手がかりを付ける。runTarget は、行が持つ
// セッションのエンジンを言わないとき（ワークスペースごとの並び）に使う、サイドバーが出しているリモートセッション。
type SessionHoverCardRows = { runTarget: string | null; card: HoverCardControls };

export const SessionHoverCardContext = createContext<SessionHoverCardRows | null>(null);

// 載せられるポインターだけでカードを出す。指で触れたときの pointerover は、押すのと同時に来るためである。
function pointerCanHover(event: PointerEvent<HTMLElement>): boolean {
  return event.pointerType === "mouse" || event.pointerType === "pen";
}

function inQuietPart(target: EventTarget): boolean {
  return target instanceof Element && target.closest(`[${hoverCardQuietAttribute}]`) !== null;
}

// useSessionHoverCardEnabled は、行に載せたときにカードを出す画面か（PC の組み方）を返す。
export function useSessionHoverCardEnabled(): boolean {
  return useContext(SessionHoverCardContext) !== null;
}

// useSessionHoverCardRows は、セッションの行に付ける手がかりを作る関数を返す。カードを出さない画面（スマホの組み方）
// では何も付けない。runTarget を省くと、サイドバーが出しているリモートセッションのセッションとして扱う。
export function useSessionHoverCardRows(): (sessionId: string, runTarget?: string | null) => SessionHoverCardRowProps | Record<string, never> {
  const rows = useContext(SessionHoverCardContext);
  return (sessionId, runTarget) => (rows === null ? {} : rowProps(rows.card, activityRowKey({ runTarget: runTarget === undefined ? rows.runTarget : runTarget, session: { id: sessionId } })));
}

function rowProps(card: HoverCardControls, key: string): SessionHoverCardRowProps {
  return {
    onPointerOver: (event) => {
      // メニューやダイアログを開いているあいだは出さない。カードがメニューの上に重なるためである。
      if (!pointerCanHover(event) || isDismissibleLayerOpen()) return;
      if (inQuietPart(event.target)) card.quiet();
      else card.point({ key, anchor: event.currentTarget });
    },
    onPointerLeave: card.leave,
    onPointerDown: () => card.hold(key),
    // クリックで付いたフォーカスでは出さない。押したときに閉じたカードを、すぐ出し直さないためである。
    onFocus: (event) => {
      if (inQuietPart(event.target)) card.quiet();
      else if (event.target instanceof Element && event.target.matches(":focus-visible")) card.focus({ key, anchor: event.currentTarget });
    },
    onBlur: card.blur,
  };
}
