import type { ReactNode } from "react";

// DialogScrollBody は、見出しとボタンの行を固定したダイアログ（ModalShell の bands）の、あいだでスクロールする中身である。
// 中の行は縮めない（*:shrink-0）。スマホの組み方で最小の高さが付く行（チェックボックスと文）は、縮められると字が枠から
// はみ出す。className には行の間隔を渡す。
export function DialogScrollBody({ className, children }: { className: string; children: ReactNode }) {
  return <div className={`flex min-h-0 flex-col overflow-y-auto p-4 *:shrink-0 ${className}`}>{children}</div>;
}
