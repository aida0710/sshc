import { useTranslate } from "../i18n/context";
import { StatusPill } from "./StatusPill";

// BackgroundWorkPill は、Claude Code が返事を終えるか止められたあとも、バックグラウンドで動かしたコマンドや
// エージェントが残っているあいだ、作業中の表示（WorkingStatusPill）の代わりに出す。Claude Code は次の文を待っていて、
// 止めるものも無いので、縁の光と時間は出さず、印も薄い色にする。
export function BackgroundWorkPill() {
  const t = useTranslate();
  return (
    <StatusPill tone="background">
      <span>{t("conversation.backgroundWork")}</span>
    </StatusPill>
  );
}
