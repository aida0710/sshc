import type { ReactNode } from "react";
import { WorkingMark } from "../ui/WorkingMark";

// statusPillRadius は、ピル（h-7、高さ 28px）の角丸。縁をなぞる光（EdgeGlow）に渡す。
export const statusPillRadius = 14;

// StatusPillTone は、Claude Code の今の様子。
// - working: 作業している。
// - waiting: 進んでいない。待っていることを注意の色で言う。
// - background: 返事は終わり、バックグラウンドの作業だけが残っている。目を引かないように薄くする。
type StatusPillTone = "working" | "waiting" | "background";

const tones: Record<StatusPillTone, { pill: string; mark: string }> = {
  working: { pill: "border-line text-ink", mark: "text-accent" },
  waiting: { pill: "border-notice-line text-ink", mark: "text-notice-ink" },
  background: { pill: "border-line text-ink-muted", mark: "text-ink-faint" },
};

// StatusPill は、会話の終わりに出す、Claude Code の様子の小さな表示の枠と印である。
export function StatusPill({ tone, children }: { tone: StatusPillTone; children: ReactNode }) {
  const look = tones[tone];
  return (
    <div className={`relative flex h-7 w-fit max-w-full items-center gap-2 rounded-full border bg-card pl-[9px] pr-3 text-xs ${look.pill}`}>
      <WorkingMark className={`size-3 ${look.mark}`} />
      {children}
    </div>
  );
}
