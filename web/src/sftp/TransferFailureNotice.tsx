import { useTranslate } from "../i18n/context";
import { FloatNoticeLayer, floatNoticeAction, type FloatNoticePlacement } from "../ui/FloatNoticeLayer";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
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
  return (
    <FloatNoticeLayer notice={(placement) => (failures.length === 0 ? null : (
      <TransferFailureCard failures={failures} placement={placement} retrying={retrying} problem={problem} onRetry={onRetry} onDismiss={onDismiss} />
    ))} />
  );
}

function TransferFailureCard({ failures, placement, retrying, problem, onRetry, onDismiss }: {
  failures: readonly TransferNotice[];
  placement: FloatNoticePlacement;
  retrying: boolean;
  problem: string;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  return (
    <div
      role="alert"
      data-transfer-failure-notice=""
      data-placement={placement}
      className="sshc-float-notice pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-md border border-danger/50 bg-toolbar/95 py-2 pl-3 pr-1 text-xs text-ink shadow-float backdrop-blur"
    >
      <Icon name="warning" className="mt-px size-3.5 shrink-0 text-danger" />
      <div className="flex min-w-0 grow flex-col gap-1">
        <p className="break-words font-medium">{failedText(t, failures)}</p>
        {problem === "" ? null : <p className="break-words text-danger">{problem}</p>}
        <div className="-ml-2 flex flex-wrap items-center gap-1">
          <button data-press-shrink="" type="button" className={floatNoticeAction} disabled={retrying} aria-busy={retrying || undefined} onClick={onRetry}>
            {failures.length === 1 ? t("sftp.manager.retry") : t("sftp.manager.retryFailed", { count: failures.length })}
          </button>
        </div>
      </div>
      <IconButton label={t("sftp.notice.dismiss")} size="compact" onClick={onDismiss}>
        <Icon name="close" className="size-3" />
      </IconButton>
    </div>
  );
}
