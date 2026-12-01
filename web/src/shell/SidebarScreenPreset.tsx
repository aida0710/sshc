import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { useScreenPresetChoice } from "../settings/useScreenPresetChoice";
import { ChevronSelect } from "../ui/ChevronSelect";
import { Icon } from "../ui/icons";

// SidebarScreenPreset は、サイドバーの下、リモートセッションを選ぶ欄の上で、この画面が読むプリセットを切り替える。
export function SidebarScreenPreset() {
  const t = useTranslate();
  const selectId = useId();
  const { value, options, choose } = useScreenPresetChoice();
  return (
    <div data-sidebar-screen-preset className="flex min-h-9 items-center gap-2 border-t border-line px-3 py-1.5">
      <Icon name="appearance" className="size-4 shrink-0 text-ink-muted" />
      <label htmlFor={selectId} className="min-w-0 flex-1 truncate text-xs text-ink-muted">{t("menu.screenPreset")}</label>
      <ChevronSelect id={selectId} value={value} onChange={(event) => choose(event.target.value)} className="max-w-[120px] bg-well">
        {options}
      </ChevronSelect>
    </div>
  );
}
