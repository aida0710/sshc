import { useSyncExternalStore } from "react";
import { chooseRemoteSessionIndicator as sendRemoteSessionIndicator, type RemoteEngineList, type RemoteSessionIndicator } from "../api/remoteEngines";

// リモートセッションを選んでいる間、この画面に出すもの。frame は画面の枠と上の端のラベル、label はラベルだけ、none は
// 何も出さない。none でも、サイドバーの［リモートセッション］のボタンには接続名が出る。
// このマシンのリモートセッションの一覧（/api/v1/engines）が持つ。接続先には送らず、同期もしない。プリセットに置くと、
// 設定の文書と同期するファイルに知らない項目が増え、古い sshc がそれを読めなくなるためである。
export const remoteSessionIndicators: readonly RemoteSessionIndicator[] = ["frame", "label", "none"];

// 一覧が値を持たないとき（選んでいない、一覧を読めなかった）の表示。
const defaultIndicator: RemoteSessionIndicator = "frame";

// indicator は、一覧から読んだ表示。null は、一覧をまだ読んでいない。
let indicator: RemoteSessionIndicator | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function keep(next: RemoteSessionIndicator): void {
  if (indicator === next) return;
  indicator = next;
  for (const listener of listeners) listener();
}

// keepRemoteSessionIndicator は、読んだリモートセッションの一覧から、選んだ表示を覚える。
export function keepRemoteSessionIndicator(listed: RemoteEngineList): void {
  keep(listed.indicator ?? defaultIndicator);
}

// finishReadingRemoteSessionIndicator は、一覧の最初の読み取りが済んだ（読めなかったときも）ことを残す。読めなかった
// ときは、選んでいないときと同じ表示にする。
export function finishReadingRemoteSessionIndicator(): void {
  if (indicator === null) keep(defaultIndicator);
}

function currentRemoteSessionIndicator(): RemoteSessionIndicator | null {
  return indicator;
}

// useRemoteSessionIndicator は、リモートセッションを選んでいる間、この画面に出すもの。一覧を読むまでは null で、
// そのあいだは何も出さない。何も出さないと選んだ画面に、起動してすぐ枠が出て消えるのを避ける。
export function useRemoteSessionIndicator(): RemoteSessionIndicator | null {
  return useSyncExternalStore(subscribe, currentRemoteSessionIndicator);
}

// chooseRemoteSessionIndicator は、この画面に出すものを next にして、このマシンに残す。
export async function chooseRemoteSessionIndicator(next: RemoteSessionIndicator): Promise<void> {
  keepRemoteSessionIndicator(await sendRemoteSessionIndicator(next));
}

// resetRemoteSessionIndicatorForTests は、テストで、一覧をまだ読んでいない状態に戻す。
export function resetRemoteSessionIndicatorForTests(): void {
  indicator = null;
  for (const listener of listeners) listener();
}
