import { useTranslate } from "../i18n/context";
import { revealInvisibleCharacters } from "../ui/unicodeFormatCharacters";
import { ConversationMarkdown } from "./ConversationMarkdown";

// ProposedPlan は、Claude Code が進めてよいかを聞く計画である。長い計画は枠の中でスクロールして読み、下に続く選択肢を
// 画面の外へ押し出さない。不可視文字は、許可のカードのほかの中身と同じく <U+…> の形にして出す。
export function ProposedPlan({ plan }: { plan: string }) {
  const t = useTranslate();
  const shown = revealInvisibleCharacters(plan);
  return (
    <>
      <div role="region" aria-label={t("conversation.plan")} tabIndex={0} className="mt-2 max-h-[40dvh] overflow-auto rounded-md border border-line bg-canvas px-3 py-2">
        <ConversationMarkdown text={shown} />
      </div>
      {shown === plan ? null : <p className="mt-1.5 text-xs text-notice-ink">{t("conversation.invisibleCharactersShown")}</p>}
    </>
  );
}
