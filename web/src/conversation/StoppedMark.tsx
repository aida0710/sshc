import { useTranslate } from "../i18n/context";

// StoppedMark は、会話の中の、ユーザーが作業を止めた所に出す1行である。発言ではないので、吹き出しにしない。印は、
// 入力欄の止めるボタンと同じ四角にする。
export function StoppedMark() {
  const t = useTranslate();
  return (
    <p className="flex items-center gap-2 text-xs text-ink-muted">
      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[2px] border-2 border-ink-muted" />
      {t("conversation.stopped")}
    </p>
  );
}
