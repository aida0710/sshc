import { useTranslate } from "../i18n/context";
import { letterSpacings, lineHeights } from "../terminal/terminalLook";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

// withCurrent は、選択肢に無い値（設定のファイルを手で書いたもの）も、その値のまま選んでいるように見せる。
function withCurrent(choices: readonly number[], current: number): readonly number[] {
  return choices.includes(current) ? choices : [...choices, current];
}

// ターミナルの行の高さと、字と字のあいだ。
export function TerminalSpacingFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  return (
    <>
      <SettingRow setting="line-height" reset={fieldReset(props, ["lineHeight"])} label={t("terminal.lineHeightLabel")}>
        <ChoiceSelect value={String(draft.lineHeight)}
          choices={withCurrent(lineHeights, draft.lineHeight).map((rate) => ({ value: String(rate), label: t("terminal.multiplier", { rate }) }))}
          onChange={(next) => edit({ lineHeight: Number(next) })} />
      </SettingRow>
      <SettingRow setting="letter-spacing" reset={fieldReset(props, ["letterSpacing"])} label={t("terminal.letterSpacingLabel")}>
        <ChoiceSelect value={String(draft.letterSpacing)}
          choices={withCurrent(letterSpacings, draft.letterSpacing).map((pixels) => ({ value: String(pixels), label: `${pixels}px` }))}
          onChange={(next) => edit({ letterSpacing: Number(next) })} />
      </SettingRow>
    </>
  );
}
