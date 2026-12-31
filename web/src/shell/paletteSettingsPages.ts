import type { Translate } from "../i18n/context";
import { settingsPageTerms } from "../settings/settingsItems";
import { settingsPageMeta, settingsPages, type SettingsPage } from "../settings/settingsRoute";
import type { PaletteCommand } from "./CommandPalette";

// paletteSettingsPages は、設定のページそのものを Ctrl/Cmd+K で探せるようにする。項目の索引だけでは、中に項目の無い
// ページ（Keyboard shortcuts など）へ検索から行けない。設定の1項目と同じく、何か打ったときだけ並べる。
export function paletteSettingsPages({ t, openSettingsPage }: {
  t: Translate;
  openSettingsPage: (page: SettingsPage) => void;
}): PaletteCommand[] {
  return settingsPages.map((page) => ({
    id: `settings-page:${page}`,
    kind: "setting",
    label: t(settingsPageMeta[page].label),
    detail: t("section.settings"),
    search: `${settingsPageTerms[page]} 設定`,
    onlyWhenSearched: true,
    run: () => openSettingsPage(page),
  }));
}
