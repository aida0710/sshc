import { useTranslate } from "../i18n/context";
import type { IconName } from "../ui/icons";
import type { SettingsTab } from "./settingsRoute";
import { useShownRunTarget } from "./settingsStore";

// SettingsTabLabel は、タブの名前と、その下に添える、何の設定かの1行。
export type SettingsTabLabel = { tab: SettingsTab; label: string; caption: string; icon: IconName };

// useSettingsTabs は、設定のタブとその名前。Settings の画面と Menu で同じ並びと名前を出すために、ここで決める。
// リモートセッションを選んでいるあいだは、その接続名のタブが増え、画面を出しているこのマシンは「クライアント」と
// 呼ぶ: 画面全体が接続先のものになっていて、「このマシン」がどちらを指すかが決まらないからである。
export function useSettingsTabs(): { tabs: SettingsTabLabel[]; remoteShown: boolean } {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  const tabs: SettingsTabLabel[] = [
    { tab: "preset", label: t("settings.tabPreset"), caption: t("settings.tabPresetCaption"), icon: "appearance" },
    runTarget === null
      ? { tab: "thisMachine", label: t("settings.tabThisMachine"), caption: t("settings.tabThisMachineCaption"), icon: "engine" }
      : { tab: "thisMachine", label: t("settings.tabClient"), caption: t("settings.tabClientCaption"), icon: "engine" },
  ];
  if (runTarget !== null) tabs.push({ tab: "remote", label: runTarget, caption: t("settings.tabRemoteCaption"), icon: "global" });
  return { tabs, remoteShown: runTarget !== null };
}
