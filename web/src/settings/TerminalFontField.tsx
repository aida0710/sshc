import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { fontFamilyInput } from "../terminal/terminalFontChoice";
import { control } from "../ui/form";
import { fonts } from "../ui/monospaceFonts";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

// namedChoice は、選択肢のうち「名前で指定」。用意したフォントの名前（monospaceFonts）と重ならない。
const namedChoice = "named";

// ターミナルのフォント。用意したフォントから選ぶか、PC に入っているフォントを名前で書く。名前は、コンマで区切って
// 複数書ける。並びのフォントが無い字は、既定の並びのフォントで描く。
export function TerminalFontField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  // 名前で指定を選んだあと、まだ名前を打っていないあいだも、名前の欄を出し続ける。
  const [naming, setNaming] = useState(false);
  const named = naming || draft.fontFamily !== "";
  const choices = [
    { value: "", label: t("terminal.fontFollowsSystem") },
    ...fonts.map((font) => ({ value: font.name, label: font.label })),
    { value: namedChoice, label: t("terminal.fontNamed") },
  ];
  return (
    <SettingRow setting="font" reset={fieldReset(props, ["font", "fontFamily"])} label={t("terminal.fontLabel")}
      hint={named ? t("terminal.fontNamedHint") : t("terminal.fontHint")} interactiveChildren>
      <span className="grid gap-2">
        <ChoiceSelect aria-label={t("terminal.fontLabel")} value={named ? namedChoice : draft.font} choices={choices}
          onChange={(next) => {
            setNaming(next === namedChoice);
            edit(next === namedChoice ? { font: "" } : { font: next, fontFamily: "" });
          }} />
        {named ? (
          <input
            type="text"
            aria-label={t("terminal.fontNamedLabel")}
            className={`${control} font-mono`}
            value={draft.fontFamily}
            spellCheck={false}
            maxLength={256}
            // oxlint-disable-next-line sshc/no-literal-ui-text -- フォントの名前の入力例で、どの言語でも同じに書く
            placeholder="Cascadia Code, Consolas"
            onChange={(event) => edit({ fontFamily: fontFamilyInput(event.target.value) })}
          />
        ) : null}
      </span>
    </SettingRow>
  );
}
