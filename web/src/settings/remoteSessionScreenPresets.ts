import { useSyncExternalStore } from "react";
import type { RemoteEngineList } from "../api/remoteEngines";

// リモートセッションごとに、このマシンの画面が読むと選んだ、このマシンのプリセットの id（リモートセッションの ID から引く）。
// このマシンのリモートセッションの一覧（/api/v1/engines）が持つ。接続先には送らず、同期もしない。
let chosen: Readonly<Record<string, string>> = {};
// listRead は、一覧を一度読み終えた（または読めなかった）か。それまでは、選んだものがあるか分からない。
let listRead = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// keepChosenScreenPresets は、読んだリモートセッションの一覧から、選んだプリセットを覚える。
export function keepChosenScreenPresets(listed: RemoteEngineList): void {
  const firstRead = !listRead;
  listRead = true;
  const next = Object.fromEntries(listed.engines.flatMap((engine) => engine.screenPreset === undefined ? [] : [[engine.id, engine.screenPreset]]));
  const unchanged = Object.keys(next).length === Object.keys(chosen).length && Object.entries(next).every(([runTarget, presetId]) => chosen[runTarget] === presetId);
  if (unchanged && !firstRead) return;
  if (!unchanged) chosen = next;
  for (const listener of listeners) listener();
}

// useChosenScreenPresets は、リモートセッションの ID から、その接続先でこの画面が読むと選んだプリセットの id を引く。
export function useChosenScreenPresets(): Readonly<Record<string, string>> {
  return useSyncExternalStore(subscribe, currentChosenScreenPresets);
}

// currentChosenScreenPresets は、React の外で読む useChosenScreenPresets である。
export function currentChosenScreenPresets(): Readonly<Record<string, string>> {
  return chosen;
}

// finishReadingChosenScreenPresets は、一覧の最初の読み取りが済んだ（読めなかったときも）ことを残す。
export function finishReadingChosenScreenPresets(): void {
  if (listRead) return;
  listRead = true;
  for (const listener of listeners) listener();
}

// useChosenScreenPresetsRead は、一覧を一度読み終えた（または読めなかった）か。
export function useChosenScreenPresetsRead(): boolean {
  return useSyncExternalStore(subscribe, currentChosenScreenPresetsRead);
}

// currentChosenScreenPresetsRead は、React の外で読む useChosenScreenPresetsRead である。
export function currentChosenScreenPresetsRead(): boolean {
  return listRead;
}

// resetChosenScreenPresetsForTests は、テストで、一覧をまだ読んでいない状態に戻す。
export function resetChosenScreenPresetsForTests(): void {
  chosen = {};
  listRead = false;
  for (const listener of listeners) listener();
}
