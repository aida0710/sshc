import { useSyncExternalStore } from "react";

// ターミナルに今出ている知らせのカード（TerminalNoticeCard）を、セッションごとに持つ。ターミナルで打った Tab はシェルへ
// 届くので、キーボードだけでカードへ移るには、ターミナルの外（コマンド検索）からフォーカスを移す。
const focusCardBySession = new Map<string, () => void>();
const listeners = new Set<() => void>();

function tellListeners(): void {
  for (const listener of listeners) listener();
}

// registerShownNoticeCard は、セッションのカードが出たことと、そのカードへのフォーカスの移し方を覚える。返す関数で外す。
export function registerShownNoticeCard(sessionId: string, focusCard: () => void): () => void {
  focusCardBySession.set(sessionId, focusCard);
  tellListeners();
  return () => {
    if (focusCardBySession.get(sessionId) !== focusCard) return;
    focusCardBySession.delete(sessionId);
    tellListeners();
  };
}

// focusShownNoticeCard は、セッションのターミナルに出ているカードへフォーカスを移す。出ていなければ何もしない。
export function focusShownNoticeCard(sessionId: string): void {
  focusCardBySession.get(sessionId)?.();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// useNoticeCardShown は、セッションのターミナルにカードが出ているかを答える。
export function useNoticeCardShown(sessionId: string | null): boolean {
  return useSyncExternalStore(subscribe, () => sessionId !== null && focusCardBySession.has(sessionId));
}
