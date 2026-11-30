import { useSyncExternalStore } from "react";
import type { RemoteEngineList } from "../api/remoteEngines";

// リモートセッションごとに、このマシンの画面が読むと選んだ、接続先のプリセットの id（接続名から引く）。
// このマシンのリモートセッションの一覧（/api/v1/engines）が持つ。接続先には送らず、同期もしない。
let chosen: Readonly<Record<string, string>> = {};
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// keepChosenScreenPresets は、読んだリモートセッションの一覧から、選んだプリセットを覚える。
export function keepChosenScreenPresets(listed: RemoteEngineList): void {
  const next = Object.fromEntries(listed.engines.flatMap((engine) => engine.screenPreset === undefined ? [] : [[engine.alias, engine.screenPreset]]));
  const unchanged = Object.keys(next).length === Object.keys(chosen).length && Object.entries(next).every(([alias, presetId]) => chosen[alias] === presetId);
  if (unchanged) return;
  chosen = next;
  for (const listener of listeners) listener();
}

// useChosenScreenPresets は、接続名から、その接続先でこの画面が読むと選んだプリセットの id を引く。
export function useChosenScreenPresets(): Readonly<Record<string, string>> {
  return useSyncExternalStore(subscribe, currentChosenScreenPresets);
}

// currentChosenScreenPresets は、React の外で読む useChosenScreenPresets である。
export function currentChosenScreenPresets(): Readonly<Record<string, string>> {
  return chosen;
}
