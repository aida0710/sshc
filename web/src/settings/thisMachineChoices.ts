import type { RemoteEngineList } from "../api/remoteEngines";
import { keepConversationBackground } from "./conversationBackground";
import { finishReadingRemoteSessionIndicator, keepRemoteSessionIndicator } from "./remoteSessionIndicator";
import { finishReadingChosenScreenPresets, keepChosenScreenPresets } from "./remoteSessionScreenPresets";

// このマシンのリモートセッションの一覧（/api/v1/engines）は、足したエンジンのほかに、このマシンだけの画面の選択
// （リモートセッションごとのプリセット、リモートセッション中の表示、チャットの背景）も返す。一覧を読んだ所は、
// どこでもこれで全部を覚える。

// keepThisMachineChoices は、読んだ一覧から、このマシンだけの画面の選択を覚える。
export function keepThisMachineChoices(listed: RemoteEngineList): void {
  keepChosenScreenPresets(listed);
  keepRemoteSessionIndicator(listed);
  keepConversationBackground(listed);
}

// finishReadingThisMachineChoices は、一覧の最初の読み取りが済んだ（読めなかったときも）ことを残す。
export function finishReadingThisMachineChoices(): void {
  finishReadingChosenScreenPresets();
  finishReadingRemoteSessionIndicator();
}
