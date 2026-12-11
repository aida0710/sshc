import { useTranslate } from "../i18n/context";
import { paletteChoices } from "../terminal/customPalettes";
import { useEditedPalettes } from "./customPaletteDraft";
import { followTheme } from "../terminal/themePalette";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

// 画面のテーマがライトのあいだに使う配色。ダークの配色を選んだまま、ライトのテーマで読みやすい配色に替えられる。
export function LightPaletteField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const customPalettes = useEditedPalettes();
  const choices = [
    { value: "", label: t("terminal.lightPaletteSame") },
    { value: followTheme, label: t("terminal.paletteFollowsTheme") },
    ...paletteChoices(customPalettes).map((palette) => ({ value: palette.name, label: palette.label })),
  ];
  return (
    <SettingRow setting="light-palette" reset={fieldReset(props, ["lightPalette"])} label={t("terminal.lightPaletteLabel")} hint={t("terminal.lightPaletteHint")}>
      <ChoiceSelect value={draft.lightPalette} choices={choices} onChange={(next) => edit({ lightPalette: next })} />
    </SettingRow>
  );
}
