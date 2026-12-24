import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";

// LatestNews は、さかのぼって読んでいるあいだに、会話の終わりにあって見えていないものである。asking は、Claude Code が
// 許可や答えを待っていること（waitingFor は「許可待ち」などの文）、reply は、さかのぼってから届いた返事。
export type LatestNews = { kind: "asking"; waitingFor: string } | { kind: "reply" } | null;

// ToLatestButton は、会話の終わりへ戻るボタンである。見えていないものがあれば、名前と右上の点で知らせる。点の色は、
// 待たれているとき（注意の色）と返事が届いただけのとき（さし色）で変える。
export function ToLatestButton({ news, onPress }: { news: LatestNews; onPress: () => void }) {
  const t = useTranslate();
  const detail = news === null ? "" : news.kind === "asking" ? news.waitingFor : t("conversation.newReply");
  const label = detail === "" ? t("conversation.toLatest") : t("conversation.toLatestWithNews", { news: detail });
  return (
    <button type="button" aria-label={label} title={label} onClick={onPress}
      className="pointer-events-auto relative flex size-11 items-center justify-center rounded-full border border-line bg-toolbar/95 text-ink-muted shadow-float transition-colors hover:text-ink">
      <Icon name="arrowDown" className="size-5" />
      {news === null ? null : (
        <span aria-hidden="true" className={`absolute right-0 top-0 size-3 rounded-full border-2 border-canvas ${news.kind === "asking" ? "bg-notice-ink" : "bg-accent"}`} />
      )}
    </button>
  );
}
