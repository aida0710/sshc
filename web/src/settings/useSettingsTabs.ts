import { useTranslate } from "../i18n/context";
import type { IconName } from "../ui/icons";
import type { SettingsTab } from "./settingsRoute";
import { useShownRunTarget, useThisMachineSettings } from "./settingsStore";

// SettingsTabLabel は、タブの名前と、その下に添える、何の設定かの1行。
export type SettingsTabLabel = { tab: SettingsTab; label: string; caption: string; icon: IconName };

// useSettingsTabs は、設定のタブとその名前。Settings の画面と Menu で同じ並びと名前を出すために、ここで決める。
// マシンは、接続先と同じように名前で呼ぶ（Machines で付けた名前）。リモートセッションを選んでいるあいだは、その
// 接続名のタブが増え、画面を出している側のマシンには「クライアント」と添える。
export function useSettingsTabs(): { tabs: SettingsTabLabel[]; remoteShown: boolean } {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  const thisMachine = useThisMachineSettings().document;
  const machineName = thisMachine?.machines.find((machine) => machine.id === thisMachine.machineId)?.settings.name ?? "";
  const tabs: SettingsTabLabel[] = [
    { tab: "preset", label: t("settings.tabPreset"), caption: t("settings.tabPresetCaption"), icon: "appearance" },
    {
      tab: "thisMachine",
      label: machineName === "" ? t("settings.tabThisMachine") : machineName,
      caption: t(runTarget === null ? "settings.tabThisMachineCaption" : "settings.tabClientCaption"),
      icon: "engine",
    },
  ];
  if (runTarget !== null) tabs.push({ tab: "remote", label: runTarget, caption: t("settings.tabRemoteCaption"), icon: "global" });
  return { tabs, remoteShown: runTarget !== null };
}
