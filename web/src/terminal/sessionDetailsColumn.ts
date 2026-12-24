import { createContext, useContext } from "react";
import { localStorageKeys } from "../ui/browserStorageKeys";
import type { StoredValue } from "../ui/useStoredValue";

// SessionDetailsShown は、PC のターミナルの右に、セッションの詳細の列を出すか。はじめは閉じておく。開くと本文が
// 狭くなるので、要る人だけが開く。
type SessionDetailsShown = "shown" | "hidden";
export const sessionDetailsShown: StoredValue<SessionDetailsShown> = {
  key: localStorageKeys.sessionDetailsShown,
  fallback: "hidden",
  parse: (stored) => (stored === "shown" ? "shown" : "hidden"),
};

export const sessionDetailsColumnId = "session-details";

// sessionDetailsFitQuery は、列を出せる画面の幅である。1つ狭い段階（1024px）では、サイドバーと詳細に挟まれた
// ターミナルが80桁に届かない。
export const sessionDetailsFitQuery = "(min-width: 1280px)";

// SessionDetailsColumn は、画面の枠（App）がターミナルに貸す、右の列である。中身は、選んでいるペインのターミナルが
// slot に描く（SessionDetails）。会話も作業フォルダも、そのターミナルがもう読んでいるので、列のために読み直さない。
export type SessionDetailsColumn = { open: boolean; toggle: () => void; slot: HTMLElement | null };

// SessionDetailsColumnContext は、列を出せない所（スマホの組み方と、幅の足りない画面）では null。
export const SessionDetailsColumnContext = createContext<SessionDetailsColumn | null>(null);

export function useSessionDetailsColumn(): SessionDetailsColumn | null {
  return useContext(SessionDetailsColumnContext);
}
