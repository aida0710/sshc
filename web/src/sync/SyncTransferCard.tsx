import type { ReactNode } from "react";
import type { SyncPushDraft, SyncStatus } from "../api/sync";
import { useTranslate } from "../i18n/context";
import { control, hintText } from "../ui/form";
import { PageSection } from "../ui/page";
import { Button } from "../ui/surface";
import { usePendingAction } from "../ui/usePendingAction";
import { SyncErrorNotice } from "./SyncErrorNotice";
import type { PushDraftFailure } from "./useSyncRemoteState";

// SyncTransferCard は送信の側。エンジンが数えたローカルの変更に付けるコミットメッセージと、送信するボタンを出す。
export function SyncTransferCard({ status, busy, pushDraft, pushDraftFailure, restoredUnsent, pushMessage, failure, onMessageChange, onPush }: {
  status: SyncStatus;
  busy: boolean;
  pushDraft: SyncPushDraft | null;
  pushDraftFailure: PushDraftFailure | null;
  // restoredUnsent は、復元した過去のスナップショットを、まだ送っていないか（holdsUnsentRestore）。
  restoredUnsent: boolean;
  pushMessage: string;
  // 送信できなかった理由の知らせ。
  failure: ReactNode;
  onMessageChange: (value: string) => void;
  onPush: () => Promise<void>;
}) {
  // 押したボタンだけを busy にする（SyncOverviewCard と同じ形）。失敗は SyncPanel が文にして渡す。
  const pending = usePendingAction<"push">();
  const t = useTranslate();
  const pushChangeCount =
    pushDraft === null
      ? null
      : pushDraft.added + pushDraft.modified + pushDraft.removed;
  // 送信の失敗を出しているあいだは、たいてい同じ理由なので、下書きを読めない理由を重ねない。
  const notice = failure ?? (pushDraftFailure === null
    ? null
    : <SyncErrorNotice message={pushDraftFailure.message} code={pushDraftFailure.code} />);
  return (
    <PageSection
      heading={t("sync.transferHeading")}
      headingId="sync-transfer-heading"
      hint={t(status.direction === "push" ? "sync.transferHint.push" : "sync.transferHint.both")}
    >
      <div className="flex flex-col gap-1 text-sm text-ink">
        <label htmlFor="sync-commit-message" className="font-medium">
          {t("sync.commitMessage")}
        </label>
        <input
          id="sync-commit-message"
          aria-describedby="sync-commit-message-hint"
          value={pushMessage}
          maxLength={240}
          onChange={(event) => onMessageChange(event.target.value)}
          className={control}
          placeholder={t("sync.commitMessagePlaceholder")}
        />
        <span id="sync-commit-message-hint" className={hintText}>
          {pushDraft === null
            ? t("sync.commitMessageHint")
            : pushChangeCount === 0
              ? t(restoredUnsent ? "sync.noLocalChangesAfterRestore" : "sync.noLocalChanges")
              : t("sync.commitMessageChanges", {
                  added: pushDraft.added,
                  modified: pushDraft.modified,
                  removed: pushDraft.removed,
                })}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        {/* 目立つ色は、概要の先頭のボタンだけに使う。 */}
        <Button
          busy={pending.running === "push"}
          busyLabel={t("busy.sending")}
          disabled={
            busy ||
            !status.keyConfigured ||
            pushMessage.trim() === "" ||
            pushChangeCount === null ||
            pushChangeCount === 0
          }
          onClick={() => void pending.start("push", onPush)}
        >
          {t("sync.push")}
        </Button>
      </div>
      {notice === null ? null : <div className="mt-3">{notice}</div>}
    </PageSection>
  );
}
