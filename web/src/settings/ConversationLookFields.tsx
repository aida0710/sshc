import {
  conversationFontSizeRange,
  conversationWidths,
  standardConversationFontSize,
  type ConversationFont,
  type ConversationSpacing,
  type ConversationWidth,
} from "../conversation/conversationLook";
import { useTranslate } from "../i18n/context";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { ChoiceSelect, type Choice } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { FontSizeInput } from "./TerminalSettingsFields";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

// Claude Code のチャットのフォントサイズ・幅・フォント・行間と余白。どれもチャットにだけ効き、ターミナルは変えない。
export function ConversationLookFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit, problems } = props;
  // 空欄の大きさは PC とスマホで違うので、欄には今の画面の大きさを薄く出す。
  const mobile = useMediaQuery(mobileViewportQuery);
  const widths: Choice<ConversationWidth>[] = [
    { value: "narrow", label: t("terminal.conversationWidthNarrow", { width: conversationWidths.narrow }) },
    { value: "standard", label: t("terminal.conversationWidthStandard", { width: conversationWidths.standard }) },
    { value: "wide", label: t("terminal.conversationWidthWide", { width: conversationWidths.wide }) },
    { value: "full", label: t("terminal.conversationWidthFull") },
  ];
  const fonts: Choice<ConversationFont>[] = [
    { value: "screen", label: t("terminal.conversationFontScreen") },
    { value: "terminal", label: t("terminal.conversationFontTerminal") },
  ];
  const spacings: Choice<ConversationSpacing>[] = [
    { value: "compact", label: t("terminal.conversationSpacingCompact") },
    { value: "standard", label: t("terminal.conversationSpacingStandard") },
    { value: "relaxed", label: t("terminal.conversationSpacingRelaxed") },
  ];
  return (
    <>
      <SettingRow setting="conversation-font-size" reset={fieldReset(props, ["conversationFontSize"])}
        label={t("terminal.conversationFontSizeLabel")} hint={t("terminal.conversationFontSizeHint", standardConversationFontSize)}
        error={problems.conversationFontSize}>
        <FontSizeInput value={draft.conversationFontSize} onChange={(next) => edit({ conversationFontSize: next })}
          label={t("terminal.conversationFontSizeLabel")} range={conversationFontSizeRange}
          placeholder={String(standardConversationFontSize[mobile ? "mobile" : "desktop"])} />
      </SettingRow>
      <SettingRow setting="conversation-width" reset={fieldReset(props, ["conversationWidth"])} label={t("terminal.conversationWidthLabel")}>
        <ChoiceSelect value={draft.conversationWidth} choices={widths} onChange={(next) => edit({ conversationWidth: next })} />
      </SettingRow>
      <SettingRow setting="conversation-font" reset={fieldReset(props, ["conversationFont"])} label={t("terminal.conversationFontLabel")}>
        <ChoiceSelect value={draft.conversationFont} choices={fonts} onChange={(next) => edit({ conversationFont: next })} />
      </SettingRow>
      <SettingRow setting="conversation-spacing" reset={fieldReset(props, ["conversationSpacing"])} label={t("terminal.conversationSpacingLabel")}>
        <ChoiceSelect value={draft.conversationSpacing} choices={spacings} onChange={(next) => edit({ conversationSpacing: next })} />
      </SettingRow>
    </>
  );
}
