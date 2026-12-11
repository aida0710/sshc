import { useTranslate } from "../i18n/context";
import { defaultWordSeparators, scrollSensitivities } from "../terminal/terminalOperation";
import { control } from "../ui/form";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./TerminalSettingsFields";

// マウスの操作: ダブルクリックで選ぶ単語の区切りと、ホイールの速さ。
export function TerminalPointerFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const sensitivities = scrollSensitivities.some((rate) => rate === draft.scrollSensitivity) ? scrollSensitivities : [...scrollSensitivities, draft.scrollSensitivity];
  return (
    <>
      <SettingRow setting="word-separators" reset={fieldReset(props, ["wordSeparators"])} label={t("terminal.wordSeparatorsLabel")} hint={t("terminal.wordSeparatorsHint")}>
        <input
          type="text"
          className={`${control} font-mono`}
          value={draft.wordSeparators}
          spellCheck={false}
          maxLength={64}
          placeholder={defaultWordSeparators}
          onChange={(event) => edit({ wordSeparators: event.target.value })}
        />
      </SettingRow>
      <SettingRow setting="scroll-sensitivity" reset={fieldReset(props, ["scrollSensitivity"])} label={t("terminal.scrollSensitivityLabel")}>
        <ChoiceSelect value={String(draft.scrollSensitivity)}
          choices={sensitivities.map((rate) => ({ value: String(rate), label: t("terminal.scrollSensitivityRate", { rate }) }))}
          onChange={(next) => edit({ scrollSensitivity: Number(next) })} />
      </SettingRow>
    </>
  );
}
