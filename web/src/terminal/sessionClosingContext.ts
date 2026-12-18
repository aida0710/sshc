import { createContext, useContext } from "react";
import type { SessionMotion } from "./sessionMotion";

// SessionClosing は、セッションを閉じる共通の入口と、戻ったときの動きである。行の ×、閉じるショートカットと
// コマンド検索、終わったセッションのカードの［閉じる］が closeSession を、設定の［すべて閉じる］が closeAll を通る
// （useClosedSessionUndo.ts）。どれも、エンジンが戻せるように持っているあいだ［取り消す］の知らせを出す。
export type SessionClosing = {
  closeSession: (id: string) => void;
  closeAll: () => Promise<void>;
  motionOf: (id: string) => SessionMotion | undefined;
};

export const SessionClosingContext = createContext<SessionClosing | null>(null);

// useSessionClosing は、アプリが置いた閉じる入口を返す。部品だけを描くテストでは null。
export function useSessionClosing(): SessionClosing | null {
  return useContext(SessionClosingContext);
}
