import { useEffect, useId, useState } from "react";
import { FontCards, type FontChoice } from "../fonts/FontCards";
import { useDownloadableFonts } from "../fonts/useFontLibrary";
import { useTranslate } from "../i18n/context";
import { fontFamilyInput, terminalFontStack } from "../terminal/terminalFontChoice";
import { control } from "../ui/form";
import { defaultStack, fonts, fontStack } from "../ui/monospaceFonts";
import { ResetToDefaultButton } from "../ui/ResetToDefaultButton";
import { SettingAnchor } from "./SettingRow";
import { useSettingsDraft } from "./settingsDraftContext";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

// namedChoice は、選択肢のうち「名前で指定」。用意したフォントの名前と重ならないよう、名前に使えない字を入れる。
const namedChoice = "by name";

// ターミナルのフォント。同梱しているフォント、ダウンロードするフォント、PC に入っているフォント（名前で書く）から選ぶ。
// 名前は、コンマで区切って複数書ける。並びのフォントが無い字は、既定の並びのフォントで描く。
export function TerminalFontField(props: TerminalGroupProps) {
  const t = useTranslate();
  const hintId = useId();
  const { draft, edit } = props;
  // 名前で指定を選んだあと、まだ名前を打っていないあいだも、名前の欄を出し続ける。
  const [naming, setNaming] = useState(false);
  const { discarded } = useSettingsDraft();
  useEffect(() => setNaming(false), [discarded]);
  const named = naming || draft.fontFamily !== "";
  const reset = fieldReset(props, ["font", "fontFamily"]);
  const choices: FontChoice[] = [
    { name: "", label: t("terminal.fontFollowsSystem"), stack: defaultStack },
    ...fonts.map((font) => ({ name: font.name, label: font.label, stack: font.stack })),
    ...useDownloadableFonts("terminal").map((font) => ({ name: font.name, label: font.label, stack: fontStack(font.name), download: font })),
    { name: namedChoice, label: t("terminal.fontNamed"), stack: terminalFontStack({ name: "", family: draft.fontFamily }) },
  ];
  return (
    <SettingAnchor setting="font" className="group/row @container flex flex-col gap-3 border-t border-line pb-5 pt-3.5">
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-1">
          <span className="text-sm font-medium text-ink">{t("terminal.fontLabel")}</span>
          <ResetToDefaultButton name={t("terminal.fontLabel")} reset={{
            ...reset,
            onReset: () => {
              setNaming(false);
              reset.onReset();
            },
          }} />
        </div>
        <span id={hintId} className="text-xs leading-[18px] text-ink-faint">{t(named ? "terminal.fontNamedHint" : "font.downloadHint")}</span>
      </div>
      <FontCards value={named ? namedChoice : draft.font} choices={choices} use="terminal" label={t("terminal.fontLabel")} hintId={hintId}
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
    </SettingAnchor>
  );
}
