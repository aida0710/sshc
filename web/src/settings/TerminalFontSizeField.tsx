import { useTranslate } from "../i18n/context";
import { defaultFontSize, fontSizeRange } from "../terminal/fontSize";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";
import { FontSizeInput } from "./TerminalSettingsFields";

// TerminalFontSizeField は、ターミナルのフォントサイズの行。よく変える設定なので、見本を並べる高い一覧（配色とフォント）
// より上、表示のタブの先頭に置く。
export function TerminalFontSizeField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit, problems } = props;
  return (
    <SettingRow setting="font-size" reset={fieldReset(props, ["fontSize"])} label={t("terminal.fontSizeLabel")} hint={t("terminal.fontSizeHint", { size: defaultFontSize })} error={problems.fontSize}>
      <FontSizeInput value={draft.fontSize} onChange={(next) => edit({ fontSize: next })}
        label={t("terminal.fontSizeLabel")} range={fontSizeRange} placeholder={String(defaultFontSize)} />
    </SettingRow>
  );
}
