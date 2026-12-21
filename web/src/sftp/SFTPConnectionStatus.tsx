import { useEffect, useRef, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { PanelState } from "../ui/PanelState";

// SFTPConnectionStatus は、タブがSSHの接続を待つあいだと、接続に失敗したあとに、ファイルの一覧の代わりに出す。1行で
// 段階か理由を言い、その下に、接続ログの設定が求める行を、接続中のターミナルと同じように出す。接続がユーザーの答えを
// 待つあいだ（ホスト鍵の問い）と、失敗のあとに変わったホスト鍵を確かめるあいだは、その1行の代わりに question を出す。
export function SFTPConnectionStatus({
  tone,
  title,
  log,
  action,
  question,
}: {
  tone: "loading" | "failed";
  title: string;
  log: readonly string[];
  action?: ReactNode;
  question?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 p-4">
      {question ?? <PanelState tone={tone} title={title} {...(action === undefined ? {} : { action })} className="min-h-0 py-2" />}
      {log.length === 0 ? null : <ConnectionLog lines={log} />}
    </div>
  );
}

function ConnectionLog({ lines }: { lines: readonly string[] }) {
  const t = useTranslate();
  const box = useRef<HTMLPreElement>(null);
  // Keep the newest line in view, as a terminal does while it connects.
  useEffect(() => {
    const element = box.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [lines]);
  return (
    <pre
      ref={box}
      tabIndex={0}
      aria-label={t("sftp.connectionLog")}
      className="min-h-0 w-full max-w-3xl overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-term-bg p-3 text-left font-mono text-xs leading-5 text-ink-muted"
    >
      {lines.join("\n")}
    </pre>
  );
}
