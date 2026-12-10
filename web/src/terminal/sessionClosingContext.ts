import { createContext, useContext } from "react";
import type { SessionMotion } from "./sessionMotion";

// SessionClosing は、セッションを閉じる共通の入口と、戻ったときの動きである。行の ×、閉じるショートカットと
// コマンド検索、終わったセッションのカードの［閉じる］が closeSession を通る（useClosedSessionUndo.ts）。
export type SessionClosing = {
  // offersUndo は、閉じたあとに［元に戻す］の知らせを出すかである。確かめずに閉じたときに出す。確かめてから
  // 閉じたときは出さない（戻す操作は、ショートカットとコマンド検索に残る）。
  closeSession: (id: string, options: { offersUndo: boolean }) => void;
  motionOf: (id: string) => SessionMotion | undefined;
};

export const SessionClosingContext = createContext<SessionClosing | null>(null);

// useSessionClosing は、アプリが置いた閉じる入口を返す。部品だけを描くテストでは null。
export function useSessionClosing(): SessionClosing | null {
  return useContext(SessionClosingContext);
}
