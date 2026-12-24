import { useCallback, useEffect, useState } from "react";
import type { SyncApi, SyncStatus } from "../api/sync";
import { useTranslate } from "../i18n/context";
import { usePolling } from "../ui/usePolling";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { remoteHeadStoppedSync } from "./syncOverviewActions";

// Another device's push shows up within half a minute; the bucket listing
// is a paid request, so the panel does not ask more often.
const bucketPollIntervalMs = 30_000;

export type SyncStatusState =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; value: SyncStatus };

type SyncStatusOptions = {
  api: Pick<SyncApi, "syncStatus">;
  // What the screen reads about the bucket once it knows the status: the
  // bucket's state, the history once a key is set, and the next push while
  // this device may push.
  refreshBucket: () => Promise<void>;
  resetBucket: () => void;
  refreshHistory: () => Promise<void>;
  resetHistory: () => void;
  refreshPushDraft: () => Promise<void>;
  resetPush: () => void;
  clearError: () => void;
};

// receivingStoppedByRemote は、リモートの履歴が分岐して、受信のみのマシンの自動受信が止まっているか。止まった
// ことと次に押すボタンは、同期の状態の行が言う。
export function receivingStoppedByRemote(status: SyncStatus): boolean {
  return status.direction === "pull" && remoteHeadStoppedSync(status);
}

// useSyncStatus は、同期の状態を読み、それに応じてバケットの状態・履歴・次の送信の
// 内容を読み直す。設定済みでVaultが開いているあいだは、自動同期の状態、バケットの状態、次の
// 送信の内容を定期的に読む。自動同期が裏で確認・送信・停止したあと、このマシンのファイルが
// 変わったあとも、画面が古いまま残らないようにするためである。
export function useSyncStatus({
  api,
  refreshBucket,
  resetBucket,
  refreshHistory,
  resetHistory,
  refreshPushDraft,
  resetPush,
  clearError,
}: SyncStatusOptions) {
  const t = useTranslate();
  const [statusState, setStatusState] = useState<SyncStatusState>({ phase: "loading" });
  // 定期の読み直しは、そのあとに操作の応答や読み直しで変わった状態を、古い応答で戻さない。
  const statusReads = useRequestGeneration();

  const refreshFromStatus = useCallback((next: SyncStatus) => {
    if (next.configured) void refreshBucket();
    else resetBucket();
    if (next.configured && next.keyConfigured) void refreshHistory();
    else resetHistory();
    if (next.configured && next.direction !== "pull") void refreshPushDraft();
    else resetPush();
  }, [refreshBucket, refreshHistory, refreshPushDraft, resetBucket, resetHistory, resetPush]);

  // reload は、読み直した状態を返す。読めなければ null。もう出している画面は、読み終えるまでそのまま残す。読み込み中に
  // 戻すと、スクロールの位置、開いた詳細、入力中の除外ルールが失われ、押したボタンの下に出す結果も見えなくなる。
  const reload = useCallback(async (): Promise<SyncStatus | null> => {
    const isCurrent = statusReads.begin();
    setStatusState((current) => current.phase === "ready" ? current : { phase: "loading" });
    try {
      const next = await api.syncStatus();
      if (!isCurrent()) return next;
      setStatusState({ phase: "ready", value: next });
      refreshFromStatus(next);
      if (receivingStoppedByRemote(next)) clearError();
      return next;
    } catch {
      if (!isCurrent()) return null;
      setStatusState({ phase: "error", message: t("sync.statusFailed") });
      return null;
    }
  }, [api, refreshFromStatus, t, clearError, statusReads]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const status = statusState.phase === "ready" ? statusState.value : null;
  const mayPush = status !== null && status.direction !== "pull";
  // refreshAuto は、自動同期の状態だけを読み直す。読めなければ、次の機会まで今の表示を残す。
  const refreshAuto = async () => {
    const isCurrent = statusReads.observe();
    const next = await api.syncStatus().catch(() => null);
    if (next === null || !isCurrent()) return;
    setStatusState((current) => current.phase === "ready" ? { phase: "ready", value: { ...current.value, auto: next.auto } } : current);
  };
  usePolling(() => Promise.all([refreshAuto(), refreshBucket(), mayPush ? refreshPushDraft() : undefined]), {
    intervalMs: bucketPollIntervalMs,
    enabled: status !== null && status.configured && !status.locked,
  });

  // adopt は、操作の応答に入っていた状態を、読み直さずにそのまま使う。
  const adopt = useCallback((value: SyncStatus) => {
    statusReads.retire();
    setStatusState({ phase: "ready", value });
  }, [statusReads]);

  // adoptAndRefresh は、バケットかこのマシンの変更が変わる操作（送信・同期・最初の設定）の
  // 応答を使い、その状態に応じて読み直す。
  const adoptAndRefresh = useCallback((value: SyncStatus) => {
    adopt(value);
    refreshFromStatus(value);
  }, [adopt, refreshFromStatus]);

  return { statusState, reload, adopt, adoptAndRefresh };
}
