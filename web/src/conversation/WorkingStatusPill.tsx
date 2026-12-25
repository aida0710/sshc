import type { ReactNode } from "react";
import { EdgeGlow } from "../ui/EdgeGlow";
import { StatusPill, statusPillRadius } from "./StatusPill";

// WorkingStatusPill は、Claude Code が作業しているあいだ、会話の終わりに出す小さな表示である。形の変わる印と文に
// 加えて、縁を光がゆっくり回り、止まっていないことを知らせる。detail は、文の後ろに薄く出す時間である。動き続けるので、
// 読み上げに出さない。
export function WorkingStatusPill({ label, detail }: { label: string; detail: ReactNode }) {
  return (
    <StatusPill tone="working">
      <span>{label}</span>
      <span aria-hidden="true" className="tabular-nums text-ink-muted">{detail}</span>
      <EdgeGlow radius={statusPillRadius} play="travel" />
    </StatusPill>
  );
}
