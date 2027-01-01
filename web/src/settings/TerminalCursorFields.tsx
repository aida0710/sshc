import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { cursorStyles, cursorWidthRange, inactiveCursorStyles, type CursorStyle, type InactiveCursorStyle } from "../terminal/terminalLook";
import { CheckboxField } from "../ui/form";
import { ChoiceSelect } from "./ChoiceSelect";
import { OptionalColorField } from "./OptionalColorField";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";
import { usePaletteOnScreen } from "./usePaletteOnScreen";

const cursorStyleLabels: Record<CursorStyle, MessageKey> = {
  block: "terminal.cursorStyle.block",
  bar: "terminal.cursorStyle.bar",
  underline: "terminal.cursorStyle.underline",
};

const inactiveCursorStyleLabels: Record<InactiveCursorStyle, MessageKey> = {
  outline: "terminal.cursorInactiveStyle.outline",
  block: "terminal.cursorStyle.block",
  bar: "terminal.cursorStyle.bar",
  underline: "terminal.cursorStyle.underline",
  none: "terminal.cursorInactiveStyle.none",
};

const cursorWidths = Array.from({ length: cursorWidthRange.max - cursorWidthRange.min + 1 }, (_, index) => cursorWidthRange.min + index);

// ターミナルのカーソルの形、点滅、フォーカスが無いときの形、バーの太さ、色。
export function TerminalCursorFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const palette = usePaletteOnScreen(draft);
  return (
    <>
      <SettingRow setting="cursor-style" reset={fieldReset(props, ["cursorStyle", "cursorBlink"])} label={t("terminal.cursorStyleLabel")}
        actions={<CheckboxField label={t("terminal.cursorBlinkLabel")} checked={draft.cursorBlink} onChange={(checked) => edit({ cursorBlink: checked })} />}>
        <ChoiceSelect value={draft.cursorStyle}
          choices={cursorStyles.map((style) => ({ value: style, label: t(cursorStyleLabels[style]) }))}
          onChange={(next) => edit({ cursorStyle: next })} />
      </SettingRow>
      <SettingRow setting="cursor-width" reset={fieldReset(props, ["cursorWidth"])} label={t("terminal.cursorWidthLabel")} hint={t("terminal.cursorWidthHint")}>
        <ChoiceSelect value={String(draft.cursorWidth)}
          choices={cursorWidths.map((width) => ({ value: String(width), label: `${width}px` }))}
          onChange={(next) => edit({ cursorWidth: Number(next) })} />
      </SettingRow>
      <SettingRow setting="cursor-inactive-style" reset={fieldReset(props, ["cursorInactiveStyle"])} label={t("terminal.cursorInactiveStyleLabel")}>
        <ChoiceSelect value={draft.cursorInactiveStyle}
          choices={inactiveCursorStyles.map((style) => ({ value: style, label: t(inactiveCursorStyleLabels[style]) }))}
          onChange={(next) => edit({ cursorInactiveStyle: next })} />
      </SettingRow>
      <SettingRow setting="cursor-color" reset={fieldReset(props, ["cursorColor"])} label={t("terminal.cursorColorLabel")} interactiveChildren>
        <OptionalColorField
          label={t("terminal.cursorColorLabel")}
          color={draft.cursorColor === "" ? null : draft.cursorColor}
          choiceLabels={{ standard: t("terminal.backgroundColor.palette"), custom: t("terminal.backgroundColor.custom") }}
          startFrom={{ variable: "--ui-term-cursor", withoutStyles: "#e6e6ea" }} // palette-exempt
          // カーソルは、地の色と見分けられないと見失う。
          contrastAgainst="--ui-term-bg"
          palette={palette}
          labels={{ picker: t("terminal.cursorColor.picker"), code: t("terminal.cursorColor.code"), lowContrast: t("terminal.cursorColorLowContrast") }}
          onChange={(next) => edit({ cursorColor: next ?? "" })}
        />
      </SettingRow>
    </>
  );
}
