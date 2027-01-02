import { createContext, useCallback, useContext } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { activityRowKey } from "./sessionActivity";
import { SessionEngineContext } from "./sessionDestination";
import { numberedTitle, type SessionNumbers } from "./sessionNumbers";
import { terminalDisplayTitle } from "./terminalPresentation";

// SessionNumbersContext は、名前と接続先が同じセッションに付ける番号（sessionNumbers）を、名前を出すすべての所へ渡す。
// 1か所で数えて配るのは、サイドバーの行とターミナルのヘッダーで、同じセッションに同じ番号を出すためである。
export const SessionNumbersContext = createContext<SessionNumbers>(new Map());

// useSessionNumberOf は、セッションの番号を答える関数を返す。番号の無いセッションには undefined を答える。セッションは、
// SessionEngineContext の sshc エンジンで動いているものとして探す。
export function useSessionNumberOf(): (session: TerminalSession) => number | undefined {
  const numbers = useContext(SessionNumbersContext);
  const runTarget = useContext(SessionEngineContext);
  return useCallback((session) => numbers.get(activityRowKey({ runTarget, session })), [numbers, runTarget]);
}

// useNumberedDisplayTitle は、画面に出す名前（terminalDisplayTitle）に番号を付けて答える関数を返す。名前を接続先と
// 比べる所では使わない。番号が付くと、同じ名前でも一致しなくなるためである。
export function useNumberedDisplayTitle(): (session: TerminalSession) => string {
  const numberOf = useSessionNumberOf();
  return useCallback((session) => numberedTitle(terminalDisplayTitle(session), numberOf(session)), [numberOf]);
}
