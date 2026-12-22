import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AuthenticationRouteChanges } from "../api/config";
import type { EngineApis } from "../shell/engineApis";
import { AuthenticationRouteDialog } from "./AuthenticationRouteDialog";
import { confirmingAuthenticationRoutes, type AuthenticationRouteAnswer } from "./confirmAuthenticationRoutes";

type Question = {
  changes: AuthenticationRouteChanges;
  settle: (answer: AuthenticationRouteAnswer | null) => void;
};

// useAuthenticationRouteGate は、設定を保存する前に、行き先が変わる割り当てを確かめる API（gatedApis）と、確かめる
// ダイアログ（routeQuestion）を返す。尋ねていないときの routeQuestion は null。
export function useAuthenticationRouteGate(apis: EngineApis): { gatedApis: EngineApis; routeQuestion: ReactNode } {
  const [question, setQuestion] = useState<Question | null>(null);
  const pending = useRef<Question | null>(null);

  const settle = useCallback((answer: AuthenticationRouteAnswer | null) => {
    pending.current?.settle(answer);
    pending.current = null;
    setQuestion(null);
  }, []);
  const ask = useCallback((changes: AuthenticationRouteChanges) => new Promise<AuthenticationRouteAnswer | null>((resolve) => {
    pending.current = { changes, settle: resolve };
    setQuestion(pending.current);
  }), []);
  // 実行先を替えると、尋ねている保存の相手はもう画面に無い。取り消して、待っている保存を終わらせる。
  useEffect(() => () => settle(null), [apis, settle]);

  const gatedApis = useMemo(() => ({ ...apis, config: confirmingAuthenticationRoutes(apis.config, ask) }), [apis, ask]);
  return {
    gatedApis,
    routeQuestion: question === null ? null : <AuthenticationRouteDialog changes={question.changes} onAnswer={settle} />,
  };
}
