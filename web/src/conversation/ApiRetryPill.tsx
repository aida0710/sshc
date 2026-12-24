import { useTranslate } from "../i18n/context";
import { WorkingMark } from "../ui/WorkingMark";
import type { ClaudeCodeTurn } from "./claudeCodeTurnScreen";

// ApiRetryPill は、Claude Code が API を再試行しているあいだ、作業中の表示（WorkingStatusPill）の代わりに出す。進んでいない
// ので、縁の光は出さず、待っていることを表す注意の色にする。理由は、Claude Code の画面のまま（英語）出す。
export function ApiRetryPill({ retry }: { retry: Extract<ClaudeCodeTurn, { kind: "retrying" }> }) {
  const t = useTranslate();
  const attempt = String(retry.attempt);
  const limit = String(retry.limit);
  return (
    <div className="flex h-7 w-fit max-w-full items-center gap-2 rounded-full border border-notice-line bg-card pl-[9px] pr-3 text-xs text-ink">
      <WorkingMark className="size-3 text-notice-ink" />
      <span className="shrink-0">{t("conversation.apiRetrying")}</span>
      {/* 秒読みは毎秒変わるので、読み上げには回数だけを出す。 */}
      <span className="sr-only">{`${attempt}/${limit}`}</span>
      <span aria-hidden="true" className="shrink-0 tabular-nums text-ink-muted">
        {retry.seconds === null ? `${attempt}/${limit}` : t("conversation.apiRetryIn", { attempt, limit, seconds: String(retry.seconds) })}
      </span>
      {retry.reason === "" ? null : <span title={retry.reason} className="min-w-0 truncate text-ink-muted">{retry.reason}</span>}
    </div>
  );
}
