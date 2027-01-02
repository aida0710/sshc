import type { RefObject } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { ProgramMark } from "./ProgramMark";
import { SessionNumber } from "./SessionNumber";
import { useNumberedDisplayTitle } from "./sessionNumbersContext";
import { sessionNameFont, terminalTitleParts } from "./terminalPresentation";

// SessionTitle は、セッションの名前を、前面のプログラムの印と一緒に1行で出す。sshc エンジンが作った名前
// （「vim ~/src」）は、フォルダを淡く出す。名前と接続先が同じセッションが並ぶときは、後ろに番号を出す（SessionNumber）。
// サイドバーの行、ターミナルのヘッダー、コマンド検索の結果で使う。
// 字の大きさと太さは置く場所が textClassName で決める。フォルダは太さを受け継がず、いつも普通の太さにする。
// tooltip が false なら名前の title を付けない。PC のサイドバーの行は、ポインターを置くとカードが名前を出すためである。
// textRef は、名前の文字が切れているかを測る所が渡す。
export function SessionTitle({ session, textClassName, tooltip = true, textRef }: {
  session: TerminalSession;
  textClassName: string;
  tooltip?: boolean;
  textRef?: RefObject<HTMLSpanElement | null> | undefined;
}) {
  const { name, directory } = terminalTitleParts(session);
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const program = session.presentation?.program;
  return (
    // textClassName は名前と番号の両方に効かせる。名前にだけ付けると、番号が周りの字の大きさになる。
    <span className={`flex min-w-0 items-center gap-1.5 ${textClassName}`}>
      {/* ヘッダーは同じ部品のまま別のセッションを出すので、セッションごとに印を作り直す。切り替えただけで印が動かない
          ようにするためである。 */}
      {program === undefined ? null : <ProgramMark key={session.id} program={program} />}
      <span ref={textRef} title={tooltip ? numberedDisplayTitle(session) : undefined} className={`min-w-0 truncate ${sessionNameFont(session)}`}>
        {name}
        {directory === "" ? null : <span className="font-normal text-ink-faint"> {directory}</span>}
      </span>
      <SessionNumber session={session} />
    </span>
  );
}
