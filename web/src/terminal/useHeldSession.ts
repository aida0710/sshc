import { useSyncExternalStore } from "react";

// HeldSession は、ドラッグでつかんでいるセッションである。fromSplit は、分割表示（ペインの見出しか、サイドバーの
// Split views の行）からつかんだかである。サイドバーへ落としたときに分割表示から外すのは、そこからつかんだものに限る。
// ワークスペースの一覧にあるセッションの行からつかんだものは、並べ替えるか別のワークスペースへ移すだけなので外さない。
export type HeldSession = { sessionId: string; fromSplit: boolean };

// ドラッグの間、落とす先は dataTransfer の中身を読めない（読めるのは落としたときだけである）。落とせるかどうかは
// どのセッションかで決まるので、つかんだ側がここへ置き、ターミナルとサイドバーの両方が読む。ブラウザのドラッグは
// ウィンドウに1つなので、状態も1つでよい。
let held: HeldSession | null = null;
const listeners = new Set<() => void>();

// holdSession は、つかんだセッションを置く。null は離したことである。
export function holdSession(next: HeldSession | null) {
  if (held === next) return;
  held = next;
  for (const listener of listeners) listener();
}

function release() {
  holdSession(null);
}

// つかんだ要素がドラッグの途中で画面から消えると、その要素の dragend は届かない。落とした先まで届く drop と
// 合わせてウィンドウで受け、どこで終わっても離す。
function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("dragend", release);
    window.addEventListener("drop", release);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("dragend", release);
    window.removeEventListener("drop", release);
  };
}

// useHeldSession は、いまつかんでいるセッションを返す。つかんでいなければ null。
export function useHeldSession(): HeldSession | null {
  return useSyncExternalStore(subscribe, () => held);
}
