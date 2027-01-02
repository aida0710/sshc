import type { ReactNode } from "react";
import { DisclosureSummary } from "../ui/DisclosureSummary";

// FoldedNotices は、接続先についての注意を件数の1行（summary）に折りたたむ枠である。押したときだけ中身を見せる。
// 注意は接続先やフォルダの数だけ並ぶことがあるためである。
// dense は、幅の狭いグループの列に置くときの、余白の小さい形である。スマホの組み方では、行の高さが指で押せる 44px に
// なるので、枠の上下の余白を足さず、枠の中のどこを押しても開くようにする。
export function FoldedNotices({ summary, dense = false, children }: { summary: string; dense?: boolean; children: ReactNode }) {
  return (
    <details className={`rounded-inset border border-notice-line bg-notice mobile-layout:px-3 mobile-layout:py-0 ${dense ? "px-2.5 py-1.5" : "px-3 py-2"}`}>
      <DisclosureSummary className="text-xs font-medium text-ink">{summary}</DisclosureSummary>
      <div className="mt-2 mobile-layout:mb-3 mobile-layout:mt-0.5">{children}</div>
    </details>
  );
}
