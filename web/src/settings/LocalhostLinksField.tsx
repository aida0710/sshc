import { useTranslate } from "../i18n/context";
import { localhostLinkForwardingOf, type LocalhostLinkForwarding } from "../terminal/localhostLinks";
import { ChoiceSelect, type Choice } from "./ChoiceSelect";
import { presetInterfaceOf } from "./presetInterface";
import { SettingRow } from "./SettingRow";
import { usePresetInterfaceEdit, useSettingsDraft } from "./settingsDraftContext";

// LocalhostLinksField は、SSH のセッションに出た localhost のリンクを押したときの開き方（編集しているプリセット
// の interface.localhostLinkForwarding）を選ぶ。既定の「転送して開く」は、プリセットに書かない。
export function LocalhostLinksField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const settings = presetInterfaceOf(useSettingsDraft().document, presetId);
  const editInterface = usePresetInterfaceEdit(presetId);
  const current = localhostLinkForwardingOf(settings);
  const choose = (next: LocalhostLinkForwarding) => editInterface("localhostLinkForwarding", (interfaceSettings) => ({
    ...interfaceSettings,
    localhostLinkForwarding: next === "on" ? undefined : next,
  }));
  const choices: Choice<LocalhostLinkForwarding>[] = [
    { value: "on", label: t("terminal.linkOpenForwarded") },
    { value: "ask", label: t("terminal.localhostLinksAsk") },
    { value: "off", label: t("terminal.linkOpenDirect") },
  ];
  return (
    <SettingRow setting="localhost-links" reset={{ changed: current !== "on", onReset: () => choose("on") }}
      label={t("terminal.localhostLinksLabel")} hint={t("terminal.localhostLinksHint")}>
      <ChoiceSelect value={current} choices={choices} onChange={choose} />
    </SettingRow>
  );
}
