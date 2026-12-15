import { useId } from "react";
import { FontCards, type FontChoice } from "../fonts/FontCards";
import { useDownloadableFonts } from "../fonts/useFontLibrary";
import { downloadedFontFamily } from "../fonts/downloadedFontFamily";
import { useTranslate } from "../i18n/context";
import { interfaceFontOf, withInterfaceFont } from "../theme/interfaceFont";
import { SettingAnchor } from "./SettingRow";
import { useSettingsDraft } from "./settingsDraftContext";

// システムのフォントの見本は、今の画面のフォントではなく、システムのフォントで描く。
const systemFontStack = "var(--app-system-font-family)";

// InterfaceFontField は、編集しているプリセットの、画面のフォントを選ぶ欄。カードを並べる幅が要るので、ほかの行の
// ような名前と欄の2列にはしない。
export function InterfaceFontField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const hintId = useId();
  const { document, editPreset } = useSettingsDraft();
  const preset = document?.presets.find((candidate) => candidate.id === presetId) ?? { id: presetId };
  const choices: FontChoice[] = [
    { name: "", label: t("appearance.fontSystem"), stack: systemFontStack },
    ...useDownloadableFonts("interface").map((font) => ({
      name: font.name, label: font.label, stack: `"${downloadedFontFamily(font.name)}", ${systemFontStack}`, download: font,
    })),
  ];
  return (
    <SettingAnchor setting="interface-font" className="@container flex flex-col gap-3 border-t border-line py-3.5">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-ink">{t("appearance.font")}</span>
        <span id={hintId} className="text-xs leading-[18px] text-ink-faint">{t("font.downloadHint")}</span>
      </div>
      <FontCards value={interfaceFontOf(preset)} choices={choices} use="interface" label={t("appearance.font")} hintId={hintId}
        onChange={(next) => editPreset(presetId, "appearance.font", (current) => withInterfaceFont(current, next))} />
    </SettingAnchor>
  );
}
