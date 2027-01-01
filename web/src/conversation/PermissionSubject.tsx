import { useTranslate } from "../i18n/context";
import type { PermissionScreenSubject } from "./claudeCodePermissionScreen";
import type { ConversationToolCall } from "./conversationBlocks";
import { revealInvisibleCharacters } from "../ui/unicodeFormatCharacters";
import { ProposedPlan } from "./ProposedPlan";
import { separateModifiers } from "./toolCallModifiers";
import { summaryStartsDetail } from "./toolCallTarget";
import { ToolCallDetail } from "./ToolCallDetail";

const inputBlockText = "mt-2 overflow-auto whitespace-pre-wrap break-all rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg";
const inputBlock = `${inputBlockText} max-h-32`;
// screenBlock は、ターミナルの確認の中身を出す枠である。許可を決めるのに読むものなので、ほかの枠より高くする。
const screenBlock = `${inputBlockText} max-h-[40dvh]`;

// PermissionSubject は、許可を求められているものである。会話の記録の呼び出しがあれば、何に対する呼び出しか（書く
// 場所など）と、何をするか（書く中身、差分）の両方を出す。片方だけでは、何を許可するのかが分からない。計画を進めて
// よいかの確認では、計画を出す。
//
// 呼び出しが無ければ、Claude Code が報告した文（message）と、ターミナルの確認の中身（screenSubject）を出す。報告の文は
// 書く中身も差分も言わず、長いコマンドは「…」で切るので、それだけでは何を許可するのかが分からない。
//
// どれも、不可視文字を <U+…> の形にして出す。許可を押す前に、実行されるとおりの並びで読めるようにするためである。
export function PermissionSubject({ call, message, screenSubject }: { call: ConversationToolCall | null; message: string; screenSubject: PermissionScreenSubject | null }) {
  const t = useTranslate();
  if (call === null && screenSubject !== null && screenSubject.text !== "") {
    const shown = revealInvisibleCharacters(screenSubject.text);
    return (
      <>
        {message === "" ? null : <p className="mt-2 break-all font-mono text-xs text-notice-ink">{revealInvisibleCharacters(message)}</p>}
        <pre className={screenBlock}>{shown}</pre>
        {screenSubject.cut ? <p className="mt-1.5 text-xs text-notice-ink">{t("conversation.permissionCut")}</p> : null}
        {shown === screenSubject.text ? null : <p className="mt-1.5 text-xs text-notice-ink">{t("conversation.invisibleCharactersShown")}</p>}
      </>
    );
  }
  if (call?.plan !== undefined) return <ProposedPlan plan={call.plan} />;
  const asked = call ?? { summary: message, detail: "", detailKind: "plain" as const };
  const summary = revealInvisibleCharacters(asked.summary);
  const { input, modifiers } = separateModifiers(asked);
  const detail = revealInvisibleCharacters(input);
  const shownModifiers = revealInvisibleCharacters(modifiers);
  // Summary の1行に収まらない値の全体が Detail にあるときは、同じ行を2度出さない。
  const summaryRepeated = summaryStartsDetail(asked);
  return (
    <>
      {detail === "" ? <pre className={inputBlock}>{summary}</pre> : (
        <>
          {summary === "" || summaryRepeated ? null : <p className="mt-2 break-all font-mono text-xs text-notice-ink">{summary}</p>}
          <ToolCallDetail detail={detail} kind={asked.detailKind} className={inputBlock} />
        </>
      )}
      {/* 枠は中でスクロールする。同じ枠に続けると、長いコマンドでは指定が隠れ、気付かずに許可してしまう。 */}
      {modifiers === "" ? null : <pre className={inputBlock}>{shownModifiers}</pre>}
      {summary === asked.summary && detail === input && shownModifiers === modifiers ? null : <p className="mt-1.5 text-xs text-notice-ink">{t("conversation.invisibleCharactersShown")}</p>}
    </>
  );
}
