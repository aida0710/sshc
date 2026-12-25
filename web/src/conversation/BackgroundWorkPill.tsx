import { useTranslate } from "../i18n/context";
import { WorkingMark } from "../ui/WorkingMark";

// BackgroundWorkPill は、Claude Code が返事を終えるか止められたあとも、バックグラウンドで動かしたコマンドや
// エージェントが残っているあいだ、作業中の表示（WorkingStatusPill）の代わりに出す。Claude Code は次の文を待っていて、
// 止めるものも無いので、縁の光と時間は出さず、印も薄い色にする。
export function BackgroundWorkPill() {
  const t = useTranslate();
  return (
    <div className="flex h-7 w-fit items-center gap-2 rounded-full border border-line bg-card pl-[9px] pr-3 text-xs text-ink-muted">
      <WorkingMark className="size-3 text-ink-faint" />
      <span>{t("conversation.backgroundWork")}</span>
    </div>
  );
}
