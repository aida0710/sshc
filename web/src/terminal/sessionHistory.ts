// セッションの履歴（前に見ていたセッションへ戻る・進む）の、画面に依らない計算である。履歴はブラウザの
// 戻る・進むと同じ形で、新しく見たセッションは今の位置の後ろに足し、それより先（進む側）は捨てる。

// SessionPlace は、見ていたセッション1つである。runTarget の null はクライアントのエンジン。分割表示のペインは
// セッション1つを出すので、ペインを移った履歴もセッションの履歴に入る。
export type SessionPlace = { runTarget: string | null; sessionId: string };

// SessionHistory は、見た順のセッションと、今いる位置（places の添字。空のときは -1）である。
export type SessionHistory = { places: readonly SessionPlace[]; index: number };

export type HistoryDirection = "back" | "forward";

// maxSessionHistoryPlaces は、覚えておくセッションの数である。戻る操作でさかのぼるには十分な数で、タブの
// メモリに置いても小さい。超えたら古い側から捨てる。
export const maxSessionHistoryPlaces = 100;

export const emptySessionHistory: SessionHistory = { places: [], index: -1 };

export function samePlace(a: SessionPlace, b: SessionPlace): boolean {
  return a.runTarget === b.runTarget && a.sessionId === b.sessionId;
}

// withVisit は、place を見たあとの履歴である。今いるセッションと同じなら変えない。閉じたセッション（isGone）は
// ここで履歴から除く。今いる位置より先は捨てる。
export function withVisit(history: SessionHistory, place: SessionPlace, isGone: (place: SessionPlace) => boolean): SessionHistory {
  const current = history.places[history.index];
  if (current !== undefined && samePlace(current, place)) return history;
  const kept = history.places.slice(0, history.index + 1).filter((candidate) => !isGone(candidate));
  // 閉じたセッションを除いたあとに、同じセッションが続くことがある。続けて2度戻らないよう、1つにまとめる。
  const last = kept[kept.length - 1];
  const places = last !== undefined && samePlace(last, place) ? kept : [...kept, place];
  const trimmed = places.slice(-maxSessionHistoryPlaces);
  return { places: trimmed, index: trimmed.length - 1 };
}

// historyStep は、direction へ1つ移る先の位置である。閉じたセッションと、今いるセッションと同じもの（閉じた
// セッションを挟んで同じものが並んだとき）は飛ばす。移る先が無ければ null。
export function historyStep(
  history: SessionHistory,
  direction: HistoryDirection,
  isGone: (place: SessionPlace) => boolean,
): { index: number; place: SessionPlace } | null {
  const delta = direction === "back" ? -1 : 1;
  const current = history.places[history.index];
  for (let index = history.index + delta; index >= 0 && index < history.places.length; index += delta) {
    const place = history.places[index]!;
    if (isGone(place) || (current !== undefined && samePlace(place, current))) continue;
    return { index, place };
  }
  return null;
}

// withIndex は、移った先の位置を今いる位置にした履歴である。
export function withIndex(history: SessionHistory, index: number): SessionHistory {
  return index === history.index ? history : { places: history.places, index };
}

// KnownSessions は、閉じたセッションを見分けるのに使える、読み終えた一覧である。
export type KnownSessions = {
  // engines は、リモートセッションに足してある接続先。一覧をまだ読んでいなければ null。
  engines: readonly string[] | null;
  // shown は、画面が出しているエンジンの一覧。listed は、そのエンジンが一覧を答えた（断っていない）か。
  shown: { runTarget: string | null; sessionIds: ReadonlySet<string>; listed: boolean };
  // others は、ほかのエンジンのうち、読んでいるものの一覧（useOtherRunTargetSessions）。
  others: ReadonlyMap<string | null, ReadonlySet<string>>;
};

// isClosedSession は、place が閉じたと分かっているかである。外したリモートセッションのセッションも閉じたものと
// する。読んでいないエンジンのセッションは、閉じたとは言えないので false。
export function isClosedSession(place: SessionPlace, known: KnownSessions): boolean {
  if (place.runTarget !== null && known.engines !== null && !known.engines.includes(place.runTarget)) return true;
  if (place.runTarget === known.shown.runTarget) return known.shown.listed && !known.shown.sessionIds.has(place.sessionId);
  const other = known.others.get(place.runTarget);
  return other !== undefined && !other.has(place.sessionId);
}
