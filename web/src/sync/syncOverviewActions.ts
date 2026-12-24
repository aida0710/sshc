import type { SyncDirection, SyncStatus } from "../api/sync";

// SyncOverviewAction は、同期の概要に並べる手動の操作。
// - syncNow: 今すぐ同期（送信のみなら送信、受信のみなら受信）
// - preview: リモートの変更を確認してから適用する
// - reviewRemoteHead: 自動同期が止まったあと、現在のリモートを正として受信できるか確認する
// - forcePull: 強制受信。reviewRemoteHead と同じ処理なので、同時には出さない
// - forcePush: 強制送信
export type SyncOverviewAction = "syncNow" | "preview" | "reviewRemoteHead" | "forcePull" | "forcePush";

// 先頭が、その状態で次に押すボタン（目立つ色）である。
const usualActions: Record<SyncDirection, readonly SyncOverviewAction[]> = {
  both: ["syncNow", "preview", "forcePull", "forcePush"],
  pull: ["syncNow", "preview", "forcePull"],
  push: ["syncNow", "preview", "forcePush"],
};

// リモートが先へ進んで自動同期が止まっている間は、同期も変更の確認も断られるので、進める操作だけにする。送信のみの
// マシンはリモートを受信できないので、ふだんと同じボタンのまま、強制送信か方向の変更を文で案内する。
const actionsStoppedByRemote: Record<SyncDirection, readonly SyncOverviewAction[]> = {
  both: ["reviewRemoteHead", "forcePush"],
  pull: ["reviewRemoteHead"],
  push: usualActions.push,
};

export function syncOverviewActions(direction: SyncDirection, stoppedByRemote: boolean): readonly SyncOverviewAction[] {
  return (stoppedByRemote ? actionsStoppedByRemote : usualActions)[direction];
}

// remoteHeadStoppedSync は、別のマシンがリモートを変えたので、自動同期が止まっているか。
export function remoteHeadStoppedSync(status: SyncStatus): boolean {
  return status.auto.phase === "blocked" && status.auto.detail === "remote_moved";
}
