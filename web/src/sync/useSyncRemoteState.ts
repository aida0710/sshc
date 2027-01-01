import { useCallback, useRef, useState } from "react";
import { failureCode } from "../api/client";
import type { SyncApi, SyncBucketStatus, SyncHistory, SyncPushDraft } from "../api/sync";
import type { Translate } from "../i18n/context";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { describeSyncRefusal } from "./describeSyncRefusal";

export type BucketStatusState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; value: SyncBucketStatus };

export type HistoryState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; value: SyncHistory };

// PushDraftFailure は、次に送る変更を読めなかった理由。読めるまで送信できないので、送信のボタンの下に出す。
export type PushDraftFailure = { message: string; code: string };

// describeReadFailure は、バケットの状態か履歴を読めなかった理由を文にする。sync_remote_moved は、読んでいるあいだに
// 同期が進んだか、履歴が削除されたことを表し、読み直せば解消する。送信を断られたときの文は［強制送信］を案内するので、
// 読むだけのここでは使わない。
function describeReadFailure(t: Translate, caught: unknown, otherwise: string): string {
  return failureCode(caught) === "sync_remote_moved" ? otherwise : describeSyncRefusal(t, caught, otherwise);
}

export function useSyncRemoteState(api: Pick<SyncApi, "syncPushDraft" | "syncBucketStatus" | "syncHistory">, t: Translate) {
  const [bucketState, setBucketState] = useState<BucketStatusState>({
    phase: "idle",
  });
  const [historyState, setHistoryState] = useState<HistoryState>({
    phase: "idle",
  });
  const [selectedHistoryKey, setSelectedHistoryKey] = useState<string | null>(
    null,
  );
  const [bucketHistoryExpanded, setBucketHistoryExpanded] = useState(false);
  const [pushDraft, setPushDraft] = useState<SyncPushDraft | null>(null);
  // 定期の読み直しを始めるときには消さない。同じ理由で失敗し続けるあいだ、知らせが点滅したり、読み上げが
  // 繰り返されたりしないようにする。
  const [pushDraftFailure, setPushDraftFailure] = useState<PushDraftFailure | null>(null);
  const [pushMessage, setPushMessage] = useState("");
  const pushMessageDirty = useRef(false);
  // The draft is read by the polling and again after a transfer. Only the latest read is shown, so a
  // slow poll cannot put back the message from before the transfer.
  const pushDraftGeneration = useRequestGeneration();

  // The bucket is read by the polling and again after a push. Only the latest
  // read is shown, so a slow poll cannot put back the state before the push.
  const bucketGeneration = useRequestGeneration();
  const refreshBucket = useCallback(async () => {
    const isCurrent = bucketGeneration.begin();
    setBucketState({ phase: "loading" });
    try {
      const value = await api.syncBucketStatus();
      if (isCurrent()) setBucketState({ phase: "ready", value });
    } catch (caught) {
      if (isCurrent()) setBucketState({ phase: "error", message: describeReadFailure(t, caught, t("sync.bucketStatusFailed")) });
    }
  }, [api, bucketGeneration, t]);

  const refreshHistory = useCallback(async () => {
    setHistoryState({ phase: "loading" });
    try {
      const value = await api.syncHistory();
      setHistoryState({ phase: "ready", value });
      setSelectedHistoryKey((current) =>
        current !== null &&
        value.revisions.some((revision) => revision.key === current)
          ? current
          : null,
      );
    } catch (caught) {
      setHistoryState({ phase: "error", message: describeReadFailure(t, caught, t("sync.historyFailed")) });
    }
  }, [api, t]);

  const refreshPushDraft = useCallback(async () => {
    const isCurrent = pushDraftGeneration.begin();
    try {
      const draft = await api.syncPushDraft();
      if (!isCurrent()) return;
      setPushDraft(draft);
      setPushDraftFailure(null);
      if (!pushMessageDirty.current) setPushMessage(draft.message);
    } catch (caught) {
      if (!isCurrent()) return;
      setPushDraft(null);
      setPushDraftFailure({
        message: describeSyncRefusal(t, caught, t("sync.pushDraftFailed")),
        code: failureCode(caught),
      });
    }
  }, [api, pushDraftGeneration, t]);

  const resetBucket = useCallback(() => {
    bucketGeneration.retire();
    setBucketState({ phase: "idle" });
  }, [bucketGeneration]);
  const resetHistory = useCallback(
    () => setHistoryState({ phase: "idle" }),
    [],
  );
  const resetPush = useCallback(() => {
    pushDraftGeneration.retire();
    setPushDraft(null);
    setPushDraftFailure(null);
    setPushMessage("");
    pushMessageDirty.current = false;
  }, [pushDraftGeneration]);

  return {
    bucketState,
    historyState,
    selectedHistoryKey,
    bucketHistoryExpanded,
    pushDraft,
    pushDraftFailure,
    pushMessage,
    refreshBucket,
    refreshHistory,
    refreshPushDraft,
    resetBucket,
    resetHistory,
    resetPush,
    selectHistory: (key: string) => setSelectedHistoryKey(key),
    toggleBucketHistory: () => setBucketHistoryExpanded((current) => !current),
    editPushMessage: (message: string) => {
      pushMessageDirty.current = true;
      setPushMessage(message);
    },
    acceptPushMessage: () => {
      pushMessageDirty.current = false;
    },
  };
}
