import type { Ref } from "react";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";

// SettingsSidebar は、設定を開いているあいだ、PC のサイドバーに出すもの。先頭の［戻る］で、設定を開く前の画面に戻る。
// 下の pagesSlotRef の場所には、設定の画面がページの一覧を入れる（SettingsNavigation）。セッションの一覧が見えない
// ので、許可を待っているか失敗したセッションがあれば、［戻る］に点を出して知らせる。
export function SettingsSidebar({ sessionsNeedAttention, onBack, pagesSlotRef }: {
  sessionsNeedAttention: boolean;
  onBack: () => void;
  pagesSlotRef: Ref<HTMLDivElement>;
}) {
  const t = useTranslate();
  return (
    <div data-settings-sidebar className="absolute inset-0 z-[3] flex flex-col bg-sidebar px-2.5 pb-3 pt-[18px]">
      <button type="button" onClick={onBack} aria-label={sessionsNeedAttention ? t("settings.backAttention") : undefined}
        className="sshc-focus-inset mb-3 flex min-h-[30px] shrink-0 items-center gap-2.5 rounded-md px-2 text-left text-ui text-ink-muted transition-colors hover:bg-hover hover:text-ink">
        <Icon name="chevronLeft" className="size-4 shrink-0" />
        <span className="grow">{t("settings.back")}</span>
        {sessionsNeedAttention ? (
          <span aria-hidden="true" data-navigation-attention
            className="sshc-attention-dot mr-1 size-1.5 shrink-0 rounded-full bg-notice-ink shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-notice-ink)_22%,transparent)]" />
        ) : null}
      </button>
      {/* 左右は余白ごと広げ、上下は間を空ける。はみ出しを切る箱が行にちょうど沿っていると、行のフォーカスの枠が端で欠ける。 */}
      <div ref={pagesSlotRef} className="-mx-2.5 min-h-0 flex-1 overflow-y-auto px-2.5 py-1" />
    </div>
  );
}
