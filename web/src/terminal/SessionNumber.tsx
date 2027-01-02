import type { TerminalSession } from "../api/terminalSessions";
import { useSessionNumberOf } from "./sessionNumbersContext";

// SessionNumber は、名前と接続先が同じセッションを見分ける番号である。名前のすぐ後ろに、名前より控えめな色で置く。
// 名前を「…」で縮める枠の外に置くので、幅が足りないときも番号は残る。番号の無いセッションでは何も出さない。
export function SessionNumber({ session }: { session: TerminalSession }) {
  const number = useSessionNumberOf()(session);
  if (number === undefined) return null;
  // 先頭の空白は、文字として読んだとき（読み上げ、コピー）に、番号を名前の続きの字にしないためである。
  return <span data-session-number className="shrink-0 font-normal tabular-nums text-ink-muted">{` ${number}`}</span>;
}
