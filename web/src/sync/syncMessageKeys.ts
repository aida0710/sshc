import type { SyncDirection, SyncHistoryRevision, SyncSetupCheckResponse } from "../api/sync";
import type { MessageKey } from "../i18n/messages";

// The wording for each value the engine reports about sync. Each key is written
// out in full so that the catalogue test can tell which keys are still shown;
// the Record type makes a new engine value fail to compile until it has one.

export const syncDirectionLabelKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.direction.both",
  push: "sync.direction.push",
  pull: "sync.direction.pull",
};

export const syncDirectionHintKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.direction.both.hint",
  push: "sync.direction.push.hint",
  pull: "sync.direction.pull.hint",
};

export const syncAutoHintKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.autoHint.both",
  push: "sync.autoHint.push",
  pull: "sync.autoHint.pull",
};

export const syncNowLabelKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.autoNow.both",
  push: "sync.autoNow.push",
  pull: "sync.autoNow.pull",
};

// syncNowBusyLabelKeys は、［今すぐ同期］［今すぐ送信］［今すぐ受信］を押して待っている間の文言。
export const syncNowBusyLabelKeys: Record<SyncDirection, MessageKey> = {
  both: "busy.syncing",
  push: "busy.sending",
  pull: "busy.receiving",
};

// 別のマシンが先に送信していて操作を止めたとき（sync_remote_moved）の文。送信のみのマシンは受信できないので、
// 次に押すボタンが方向で違う。
export const syncRemoteMovedKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.remoteMoved",
  push: "sync.remoteMoved.push",
  pull: "sync.remoteDiverged.pull",
};

// 変更の確認そのものが断られたときの文。前回の同期からつながらない履歴なので、もう一度確認しても進めない。
export const syncRemoteDivergedKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.remoteDiverged",
  push: "sync.remoteMoved.push",
  pull: "sync.remoteDiverged.pull",
};

// 自動同期が、リモートが先へ進んだので止まったときの文。
export const syncAutoRemoteMovedKeys: Record<SyncDirection, MessageKey> = {
  both: "sync.autoBlockedRemoteMoved",
  push: "sync.autoBlockedRemoteMovedPush",
  pull: "sync.autoBlockedRemoteMovedPull",
};

export const syncSetupStateKeys: Record<SyncSetupCheckResponse["state"], MessageKey> = {
  empty: "sync.setup.empty",
  existing: "sync.setup.existing",
  incomplete: "sync.setup.incomplete",
};

export const syncHistoryRelationLabelKeys: Record<SyncHistoryRevision["relation"], MessageKey> = {
  head: "sync.historyRelation.head",
  ancestor: "sync.historyRelation.ancestor",
  branch: "sync.historyRelation.branch",
};
