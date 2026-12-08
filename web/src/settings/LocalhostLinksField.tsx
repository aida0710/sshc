import { useTranslate } from "../i18n/context";
import { localhostLinkForwardingOf, type LocalhostLinkForwarding } from "../terminal/localhostLinks";
import { FieldRow } from "../ui/FieldRow";
import { ChoiceSelect, type Choice } from "./ChoiceSelect";
import { presetInterfaceOf } from "./presetInterface";
import { usePresetInterfaceEdit, useSettingsDraft } from "./settingsDraftContext";

// LocalhostLinksField は、SSH のセッションに出た localhost のリンクを押したときの開き方（編集しているプリセット
// の interface.localhostLinkForwarding）を選ぶ。既定の「転送して開く」は、プリセットに書かない。
export function LocalhostLinksField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const settings = presetInterfaceOf(useSettingsDraft().document, presetId);
  const editInterface = usePresetInterfaceEdit(presetId);
  const choices: Choice<LocalhostLinkForwarding>[] = [
    { value: "on", label: t("terminal.linkOpenForwarded") },
    { value: "ask", label: t("terminal.localhostLinksAsk") },
    { value: "off", label: t("terminal.linkOpenDirect") },
  ];
  return (
    <FieldRow label={t("terminal.localhostLinksLabel")} hint={t("terminal.localhostLinksHint")}>
      <ChoiceSelect value={localhostLinkForwardingOf(settings)} choices={choices}
        onChange={(next) => editInterface("localhostLinkForwarding", (current) => ({
          ...current,
          localhostLinkForwarding: next === "on" ? undefined : next,
        }))} />
    </FieldRow>
  );
}
