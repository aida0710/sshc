import { useTranslate } from "../i18n/context";
import { FloatNotice } from "../ui/FloatNotice";
import { FloatNoticeAction } from "../ui/FloatNoticeAction";
import { FloatNoticeLayer } from "../ui/FloatNoticeLayer";
import type { TransferNotice } from "./transferLedger";
import { failedText } from "./transferResultNotices";

// TransferFailureNotice は、転送の失敗の知らせである。失敗は、何もしなければ戻らないので、自動では消さず、閉じるか
// 再実行するまで残す。いくつ失敗しても1つの知らせにまとめ、件数と（そろっていれば）理由を言う。置く場所は
// FloatNoticeLayer が決める（PC は画面の下、スマホは上のバーのすぐ下）。
export function TransferFailureNotice({ failures, retrying, problem, onRetry, onDismiss }: {
  // failures は、出す失敗（shownFailures）。無ければ知らせを出さない。
  failures: readonly TransferNotice[];
  // retrying は、［再実行］を送って答えを待っているか。
  retrying: boolean;
  // problem は、再実行を断られたときの文。無ければ ""。
  problem: string;
  // onRetry は、出している失敗の転送を再実行する。
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  return (
    <FloatNoticeLayer>{failures.length === 0 ? null : (
      <FloatNotice
        tone="danger"
        role="alert"
        marker={{ "data-transfer-failure-notice": "" }}
        visibleMs={null}
        onDismiss={onDismiss}
        closeButton
        actions={(
          <FloatNoticeAction busy={retrying} onClick={onRetry}>
            {failures.length === 1 ? t("sftp.manager.retry") : t("sftp.manager.retryFailed", { count: failures.length })}
          </FloatNoticeAction>
        )}
      >
        <p className="break-words font-medium">{failedText(t, failures)}</p>
        {problem === "" ? null : <p className="break-words text-danger">{problem}</p>}
      </FloatNotice>
    )}</FloatNoticeLayer>
  );
}
