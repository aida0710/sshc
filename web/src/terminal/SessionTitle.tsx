import type { TerminalSession } from "../api/terminalSessions";
import { ProgramMark } from "./ProgramMark";
import { terminalDisplayTitle, terminalTitleParts } from "./terminalPresentation";

// SessionTitle は、セッションの名前を、前面のプログラムの印と一緒に1行で出す。sshc エンジンが作った名前
// （「vim ~/src」）は、フォルダを淡く出す。サイドバーの行、ターミナルのヘッダー、コマンド検索の結果で使う。
// 字の大きさと太さは置く場所が textClassName で決める。フォルダは太さを受け継がず、いつも普通の太さにする。
export function SessionTitle({ session, textClassName }: { session: TerminalSession; textClassName: string }) {
  const { name, directory } = terminalTitleParts(session);
  const program = session.presentation?.program;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {program === undefined ? null : <ProgramMark program={program} />}
      <span title={terminalDisplayTitle(session)} className={`min-w-0 truncate ${textClassName}`}>
        {name}
        {directory === "" ? null : <span className="font-normal text-ink-faint"> {directory}</span>}
      </span>
    </span>
  );
}
