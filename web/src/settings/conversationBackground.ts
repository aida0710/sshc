import { useSyncExternalStore } from "react";
import { chooseConversationBackground as sendConversationBackground, type RemoteEngineList } from "../api/remoteEngines";

// Claude Code のチャットに、ターミナルの背景の画像を出すか。リモートセッションの表示（remoteSessionIndicator.ts）と
// 同じく、このマシンのリモートセッションの一覧（/api/v1/engines）が持つ。接続先には送らず、同期もしない。
// プリセットに置くと、設定の文書に知らない項目が増え、古い sshc がそれを読めなくなるためである。

// 一覧が値を持たないとき（選んでいない、一覧を読めなかった）は出す。ターミナルに背景を付けた人は、同じ会話を
// 出すチャットにも背景があると思うためである。
const shownByDefault = true;

let shown = shownByDefault;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function keep(next: boolean): void {
  if (shown === next) return;
  shown = next;
  for (const listener of listeners) listener();
}

// keepConversationBackground は、読んだリモートセッションの一覧から、選んだものを覚える。
export function keepConversationBackground(listed: RemoteEngineList): void {
  keep(listed.conversationBackground ?? shownByDefault);
}

// useConversationBackground は、チャットにターミナルの背景の画像を出すかを返す。
export function useConversationBackground(): boolean {
  return useSyncExternalStore(subscribe, () => shown);
}

// chooseConversationBackground は、チャットに背景の画像を出すかを next にして、このマシンに残す。画面は先に変え、
// 残せなかったら元に戻す。
export async function chooseConversationBackground(next: boolean): Promise<void> {
  const before = shown;
  keep(next);
  try {
    keepConversationBackground(await sendConversationBackground(next));
  } catch (error) {
    keep(before);
    throw error;
  }
}
