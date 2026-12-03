import { useTranslate } from "../i18n/context";
import type { ConversationToolCall } from "./conversationBlocks";
import { revealInvisibleCharacters } from "./invisibleCharacters";
import { ToolCallDetail } from "./ToolCallDetail";

const inputBlock = "mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg";

// summaryStartsDetail は、Summary が Detail の最初の行（長ければその始め）を言っているだけかを返す。エンジンは、
// Summary の1行に収まらないコマンドの全体を Detail に入れる。そのときに同じ行を2度出さない。
function summaryStartsDetail(summary: string, detail: string): boolean {
  const firstLine = detail.trimStart().split("\n", 1)[0] ?? "";
  return firstLine === summary || (summary.endsWith("…") && firstLine.startsWith(summary.slice(0, -1)));
}

// PermissionSubject は、許可を求められているものである。会話の記録の呼び出しがあれば、何に対する呼び出しか（書く
// 場所など）と、何をするか（書く中身、差分）の両方を出す。片方だけでは、何を許可するのかが分からない。呼び出しが
// 無ければ、Claude Code が報告した文（message）を出す。
//
// どれも、不可視文字を <U+…> の形にして出す。許可を押す前に、実行されるとおりの並びで読めるようにするためである。
export function PermissionSubject({ call, message }: { call: ConversationToolCall | null; message: string }) {
  const t = useTranslate();
  const asked = call ?? { summary: message, detail: "", detailKind: "plain" as const };
  const summary = revealInvisibleCharacters(asked.summary);
  const detail = revealInvisibleCharacters(asked.detail);
  const summaryRepeated = asked.detailKind === "plain" && summaryStartsDetail(summary, detail);
  return (
    <>
      {detail === "" ? <pre className={inputBlock}>{summary}</pre> : (
        <>
          {summary === "" || summaryRepeated ? null : <p className="mt-2 break-all font-mono text-xs text-notice-ink">{summary}</p>}
          <ToolCallDetail detail={detail} kind={asked.detailKind} className={inputBlock} />
        </>
      )}
      {summary === asked.summary && detail === asked.detail ? null : <p className="mt-1.5 text-xs text-notice-ink">{t("conversation.invisibleCharactersShown")}</p>}
    </>
  );
}
