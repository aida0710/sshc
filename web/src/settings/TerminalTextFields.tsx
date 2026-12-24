import { useTranslate } from "../i18n/context";
import { contrastRatios, fontWeights } from "../terminal/terminalLook";
import { CheckboxField } from "../ui/form";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingAnchor, SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

const weightChoices = fontWeights.map((weight) => ({ value: String(weight), label: String(weight) }));

// ターミナルの文字の太さ、太字の色、コントラスト。フォントとフォントサイズは、配色と並べて表示のタブに置く（TerminalLookFields、TerminalFontSizeField）。
export function TerminalTextFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  return (
    <>
      <SettingRow setting="font-weight" reset={fieldReset(props, ["fontWeight", "fontWeightBold"])} label={t("terminal.fontWeightLabel")} hint={t("terminal.fontWeightHint")} interactiveChildren>
        <span className="flex flex-wrap items-center gap-x-[18px] gap-y-2 text-xs text-ink-muted">
          <label className="inline-flex items-center gap-2 whitespace-nowrap">
            {t("terminal.fontWeightNormalShort")}
            <ChoiceSelect aria-label={t("terminal.fontWeightNormalLabel")} value={String(draft.fontWeight)} choices={weightChoices}
              onChange={(next) => edit({ fontWeight: Number(next) })} />
          </label>
          <label className="inline-flex items-center gap-2 whitespace-nowrap">
            {t("terminal.fontWeightBoldShort")}
            <ChoiceSelect aria-label={t("terminal.fontWeightBoldLabel")} value={String(draft.fontWeightBold)} choices={weightChoices}
              onChange={(next) => edit({ fontWeightBold: Number(next) })} />
          </label>
        </span>
      </SettingRow>
      <SettingAnchor setting="bold-in-bright-colors" className="border-t border-line py-3">
        <CheckboxField label={t("terminal.boldInBrightColorsLabel")} hint={t("terminal.boldInBrightColorsHint")}
          checked={draft.boldInBrightColors} onChange={(checked) => edit({ boldInBrightColors: checked })} />
      </SettingAnchor>
      <SettingRow setting="minimum-contrast" reset={fieldReset(props, ["minimumContrastRatio"])} label={t("terminal.minimumContrastLabel")} hint={t("terminal.minimumContrastHint")}>
        <ChoiceSelect value={String(draft.minimumContrastRatio)}
          choices={contrastChoicesOf(draft.minimumContrastRatio).map((ratio) => ({
            value: String(ratio),
            // 比の書き方（4.5:1）は、どの言語でも同じである。
            label: ratio === 1 ? t("terminal.minimumContrast.off") : `${ratio}:1`,
          }))}
          onChange={(next) => edit({ minimumContrastRatio: Number(next) })} />
      </SettingRow>
    </>
  );
}

// contrastChoicesOf は、選べるコントラスト比。選択肢に無い値（設定のファイルを手で書いたもの）も、その値のまま
// 選んでいるように見せる。
function contrastChoicesOf(current: number): readonly number[] {
  return contrastRatios.some((ratio) => ratio === current) ? contrastRatios : [...contrastRatios, current];
}
