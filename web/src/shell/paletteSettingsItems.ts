import type { Translate } from "../i18n/context";
import { en, ja } from "../i18n/messages";
import { settingsItems, type SettingsItem } from "../settings/settingsItems";
import { settingsPageMeta } from "../settings/settingsRoute";
import type { PaletteCommand } from "./CommandPalette";

// paletteSettingsItems は、設定の1項目ずつを Ctrl/Cmd+K で探せるようにする。項目の名前は、画面の言語にかかわらず
// 日本語でも英語でも当たるよう、両方の文を検索の語に入れる。数が多いので、何か打ったときだけ並べる。
export function paletteSettingsItems({ t, openSettingsItem }: {
  t: Translate;
  openSettingsItem: (item: SettingsItem) => void;
}): PaletteCommand[] {
  return settingsItems.map((item) => ({
    id: `settings-item:${item.id}`,
    kind: "setting",
    label: t(item.label),
    detail: placeOf(t, item),
    search: `${ja[item.label]} ${en[item.label]} ${item.terms}`,
    onlyWhenSearched: true,
    run: () => openSettingsItem(item),
  }));
}

// placeOf は、項目がどこにあるか（ページと、ページの中の見出し）。
function placeOf(t: Translate, item: SettingsItem): string {
  const page = t(settingsPageMeta[item.page].label);
  return item.group === undefined ? page : t("palette.settingPlace", { page, group: t(item.group) });
}
