import type { ReactNode } from "react";
import { tagClass } from "../ui/Tag";
import type { SyncStatus } from "../api/sync";
import { useLanguage } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { CheckboxField, hintText } from "../ui/form";
import { PageSection } from "../ui/page";
import { Button, Notice } from "../ui/surface";
import { usePendingAction } from "../ui/usePendingAction";
import { describeAutoSync } from "./describeAutoSync";
import { describeLastSync } from "./describeLastSync";
import { SyncErrorNotice } from "./SyncErrorNotice";
import { syncAutoHintKeys, syncAutoRemoteMovedKeys, syncDirectionLabelKeys, syncNowBusyLabelKeys, syncNowLabelKeys } from "./syncMessageKeys";
import { remoteHeadStoppedSync, syncOverviewActions, type SyncOverviewAction } from "./syncOverviewActions";
import { syncRefusals } from "./syncRefusals";

// Where the configured sync stands: last run, the automatic sync switch and
// what stopped it, and the manual actions for this direction.
export function SyncOverviewCard({
  status,
  busy,
  failure,
  autoSyncFailure,
  autoFailureWithPath,
  onToggleAuto,
  onSyncNow,
  onPreviewRemoteHead,
  onPreview,
  onForcePush,
  onChangeDirection,
}: {
  status: SyncStatus;
  busy: boolean;
  // 失敗の知らせ。failure は下のボタン（と、そこから開くダイアログ）、autoSyncFailure は自動同期の切り替えのもの。
  failure: ReactNode;
  autoSyncFailure: ReactNode;
  // 自動同期が失敗した理由の、原因のファイルを示せる文。自動同期の状態は診断コードだけなので、分かるときに渡す。
  autoFailureWithPath?: string | undefined;
  onToggleAuto: (enabled: boolean) => void;
  onSyncNow: () => Promise<unknown>;
  onPreviewRemoteHead: () => Promise<unknown>;
  onPreview: () => Promise<unknown>;
  onForcePush: () => void;
  // 方向を変えるダイアログを開く。
  onChangeDirection: () => void;
}) {
  const { locale, t } = useLanguage();
  // busy は、この画面のどこで始めた同期の操作でも立つ。回転の印は、このカードで押したボタン
  // だけに出す。失敗は SyncPanel が文にして渡すので、pending.start は断られても reject しない。
  const pending = usePendingAction<SyncOverviewAction>();
  const stoppedByRemote = remoteHeadStoppedSync(status);
  const actions: Record<SyncOverviewAction, { label: MessageKey; start: () => void }> = {
    syncNow: { label: syncNowLabelKeys[status.direction], start: () => void pending.start("syncNow", onSyncNow) },
    preview: { label: "sync.preview", start: () => void pending.start("preview", onPreview) },
    reviewRemoteHead: { label: "sync.remoteHeadReview", start: () => void pending.start("reviewRemoteHead", onPreviewRemoteHead) },
    forcePull: { label: "sync.forcePull", start: () => void pending.start("forcePull", onPreviewRemoteHead) },
    // 強制送信は、確認のダイアログを開くだけで、ここでは待たない。
    forcePush: { label: "sync.forcePushShort", start: onForcePush },
  };
  return (
    <PageSection
      heading={t("sync.overviewHeading")}
      hint={describeLastSync(t, status, locale)}
      actions={(
        <>
          <span className={tagClass("accent")}>
            {t(syncDirectionLabelKeys[status.direction])}
          </span>
          <Button small disabled={busy} onClick={onChangeDirection}>
            {t("sync.changeDirection")}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        <CheckboxField
            label={t("sync.autoEnable")}
            hint={t(syncAutoHintKeys[status.direction])}
            checked={status.auto.enabled}
            disabled={busy || !status.keyConfigured}
            onChange={onToggleAuto}
        />
        {autoSyncFailure}
        {stoppedByRemote ? (
          <div className="flex flex-col gap-3">
            <Notice tone="danger">
              {t(syncAutoRemoteMovedKeys[status.direction])}
            </Notice>
            {status.direction === "push" ? null : <p className={hintText}>{t("sync.remoteHeadReviewHint")}</p>}
          </div>
        ) : status.auto.phase === "failed" ? (
          <SyncErrorNotice
            message={autoFailureWithPath ?? t(
              status.auto.detail === "wrong_passphrase"
                ? "sync.autoFailedWrongKey"
                : status.auto.detail === "snapshot_schema_unsupported"
                  ? "sync.autoFailedSchema"
                  : (syncRefusals[status.auto.detail ?? ""] ??
                    "sync.autoFailedLast"),
            )}
            code={status.auto.detail ?? "sync_internal_failed"}
          />
        ) : (
          <p role="status" className={hintText}>
            {status.auto.phase === "blocked"
              ? t(
                  status.auto.detail === "conflicts"
                    ? "sync.autoBlockedConflicts"
                    : status.auto.detail === "remote_deleted"
                      ? "sync.autoBlockedRemoteDeleted"
                      : "sync.autoBlockedRemovals",
                )
              : describeAutoSync(t, status.auto, locale)}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {syncOverviewActions(status.direction, stoppedByRemote).map((action, index) => (
            <Button
              key={action}
              kind={index === 0 ? "primary" : action === "forcePush" ? "danger" : "secondary"}
              busy={pending.running === action}
              busyLabel={t(action === "syncNow" ? syncNowBusyLabelKeys[status.direction] : "busy.checking")}
              disabled={busy || !status.keyConfigured}
              onClick={actions[action].start}
            >
              {t(actions[action].label)}
            </Button>
          ))}
        </div>
        {failure}
      </div>
    </PageSection>
  );
}
