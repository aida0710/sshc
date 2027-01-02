import { useSyncExternalStore } from "react";

// 画面は、リモートセッションを ID（run target）で指す。ID は、足したときに sshc エンジンが付け、一覧から外すまで変わらない。
// 接続名は変えられ、前の接続名を別の接続先が使うこともあるので、要求のパス、保存する選択、ターミナル・下書き・未読の印・
// 通知の tag の見分けに接続名を使うと、別のマシンを相手にする。今の接続名（runTargetName）は、画面に出す字と、このマシンの
// 接続先と照らすときにだけ使う。

// names は、ID から今の接続名を引く。一覧から消えたものも、この画面が出し続けることがあるので残す。接続名を初めて
// 知ったときと、変わったときだけ、別のものになる。
let names: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();

// runTargetName は、リモートセッションの今の接続名である。このマシン（null）なら null。一覧を読む前は、ID を返す。
export function runTargetName(runTarget: string): string;
export function runTargetName(runTarget: string | null): string | null;
export function runTargetName(runTarget: string | null): string | null {
  return runTarget === null ? null : names.get(runTarget) ?? runTarget;
}

// learnRunTargetNames は、読んだ一覧の接続名を覚える。知らなかった接続名があれば、画面に描き直させる。
export function learnRunTargetNames(engines: readonly { id: string; alias: string }[]): void {
  const learned = engines.filter(({ id, alias }) => names.get(id) !== alias);
  if (learned.length === 0) return;
  names = new Map([...names, ...learned.map(({ id, alias }) => [id, alias] as const)]);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// useRunTargetNames は、接続名を知ったときと、変わったときに、呼んだ部品を描き直す。
export function useRunTargetNames(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribe, () => names);
}

export function resetRunTargetNamesForTests(): void {
  names = new Map();
  for (const listener of listeners) listener();
}
