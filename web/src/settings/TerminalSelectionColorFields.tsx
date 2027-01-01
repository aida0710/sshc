import { useTranslate } from "../i18n/context";
import { OptionalColorField } from "./OptionalColorField";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";
import { usePaletteOnScreen } from "./usePaletteOnScreen";

// ターミナルで選んだ範囲の、地の色と文字の色。
export function TerminalSelectionColorFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const palette = usePaletteOnScreen(draft);
  return (
    <>
      <SettingRow setting="selection-background" reset={fieldReset(props, ["selectionBackground"])} label={t("terminal.selectionBackgroundLabel")} interactiveChildren>
        <OptionalColorField
          label={t("terminal.selectionBackgroundLabel")}
          color={draft.selectionBackground === "" ? null : draft.selectionBackground}
          choiceLabels={{ standard: t("terminal.backgroundColor.palette"), custom: t("terminal.backgroundColor.custom") }}
          startFrom={{ variable: "--ui-term-selection", withoutStyles: "#3a3a52" }} // palette-exempt
          // 選んだ範囲の文字は、選択範囲の文字色を決めていなければ、選ぶ前の文字の色のまま描かれる。
          contrastAgainst="--ui-term-fg"
          contrastColor={draft.selectionForeground}
          palette={palette}
          labels={{ picker: t("terminal.selectionBackground.picker"), code: t("terminal.selectionBackground.code"), lowContrast: t("terminal.selectionBackgroundLowContrast") }}
          onChange={(next) => edit({ selectionBackground: next ?? "" })}
        />
      </SettingRow>
      <SettingRow setting="selection-foreground" reset={fieldReset(props, ["selectionForeground"])} label={t("terminal.selectionForegroundLabel")} interactiveChildren>
        <OptionalColorField
          label={t("terminal.selectionForegroundLabel")}
          color={draft.selectionForeground === "" ? null : draft.selectionForeground}
          choiceLabels={{ standard: t("terminal.selectionForeground.unchanged"), custom: t("terminal.backgroundColor.custom") }}
          startFrom={{ variable: "--ui-term-fg", withoutStyles: "#e6e6ea" }} // palette-exempt
          contrastAgainst="--ui-term-selection"
          contrastColor={draft.selectionBackground}
          palette={palette}
          labels={{ picker: t("terminal.selectionForeground.picker"), code: t("terminal.selectionForeground.code"), lowContrast: t("terminal.selectionForegroundLowContrast") }}
          onChange={(next) => edit({ selectionForeground: next ?? "" })}
        />
      </SettingRow>
    </>
  );
}
