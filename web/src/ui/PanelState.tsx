import type { ReactNode } from "react";
import { WorkingMark } from "./WorkingMark";
import { loadingPlaceholder } from "./loadingPlaceholder";

export type PanelStateTone = "loading" | "empty" | "failed";

const toneClasses: Record<PanelStateTone, string> = {
  loading: "text-ink-muted",
  empty: "text-ink-muted",
  failed: "text-danger",
};

// PanelStateLayout は、答えを出す形。block は区画の中身の代わりに、真ん中に大きく出す。line は、画面のほかの部分は
// 出ていて、一部（コードの値、選択肢、記録など）だけを待つ・無い・読めないときの1行で、補足の字と同じ大きさにする
// （2026-11-25、「読み込み中…」の1行が場所ごとに字の大きさ・色・回る印の有無で違っていたのをそろえた）。
export type PanelStateLayout = "block" | "line";

// One shape for the three answers a panel can give instead of content: it is
// still coming, there is none, or it could not be fetched. Panels differ in
// what they load, not in how they say these three things. While it is still
// coming, a turning mark shows that something is happening rather than stuck.
export function PanelState({
  tone,
  title,
  detail,
  action,
  icon,
  layout = "block",
  className = "",
}: {
  tone: PanelStateTone;
  title: string;
  detail?: string;
  action?: ReactNode;
  icon?: ReactNode;
  layout?: PanelStateLayout;
  className?: string;
}) {
  if (layout === "line") {
    // すぐ終わる読み込みでは出さない（sshc-slow-status は少し待ってから出す）。待っていることは回る印で示す。
    return (
      <p
        role={tone === "failed" ? "alert" : "status"}
        aria-busy={tone === "loading"}
        className={`flex items-center gap-1.5 text-xs ${toneClasses[tone]} ${tone === "loading" ? "sshc-slow-status" : ""} ${className}`}
      >
        {tone === "loading" ? <WorkingMark className="size-3" /> : null}
        <span className="min-w-0">{title}</span>
      </p>
    );
  }
  return (
    <div
      role={tone === "failed" ? "alert" : "status"}
      aria-busy={tone === "loading"}
      {...(tone === "loading" ? loadingPlaceholder : {})}
      className={`flex min-h-32 flex-col items-center justify-center gap-2 px-4 py-8 text-center ${className}`}
    >
      {icon ?? (tone === "loading" ? <WorkingMark className="size-4 text-ink-muted" /> : null)}
      <p className={`text-sm ${toneClasses[tone]}`}>{title}</p>
      {detail === undefined ? null : <p className="max-w-prose text-xs text-ink-faint">{detail}</p>}
      {action}
    </div>
  );
}
