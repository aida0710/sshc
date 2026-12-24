import type { ReactNode } from "react";
import { EdgeGlow } from "../ui/EdgeGlow";
import { WorkingMark } from "../ui/WorkingMark";

// pillRadius は、ピル（h-7、高さ 28px）の角丸である。縁をなぞる光（EdgeGlow）に渡す。
const pillRadius = 14;

// WorkingStatusPill は、Claude Code が作業しているあいだ、会話の終わりに出す小さな表示である。形の変わる印と文に
// 加えて、縁を光がゆっくり回り、止まっていないことを知らせる。detail は、文の後ろに薄く出す時間である。動き続けるので、
// 読み上げに出さない。
export function WorkingStatusPill({ label, detail }: { label: string; detail: ReactNode }) {
  return (
    <div className="relative flex h-7 w-fit items-center gap-2 rounded-full border border-line bg-card pl-[9px] pr-3 text-xs text-ink">
      <WorkingMark className="size-3 text-accent" />
      <span>{label}</span>
      <span aria-hidden="true" className="tabular-nums text-ink-muted">{detail}</span>
      <EdgeGlow radius={pillRadius} play="travel" />
    </div>
  );
}
