import { createContext, useContext } from "react";
import type { SessionMotion } from "./sessionMotion";

// SessionClosing は、セッションを閉じる共通の入口と、閉じる・戻る動きである。行の ×、閉じるショートカットと
// コマンド検索、終わったセッションのカードの［閉じる］が closeSession を通る（useClosedSessionUndo.ts）。
export type SessionClosing = {
  closeSession: (id: string) => void;
  motionOf: (id: string) => SessionMotion | undefined;
};

export const SessionClosingContext = createContext<SessionClosing | null>(null);

// useSessionClosing は、アプリが置いた閉じる入口を返す。部品だけを描くテストでは null。
export function useSessionClosing(): SessionClosing | null {
  return useContext(SessionClosingContext);
}
