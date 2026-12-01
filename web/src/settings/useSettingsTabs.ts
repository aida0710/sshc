import { useTranslate } from "../i18n/context";
import type { SettingsTab } from "./settingsRoute";
import { useShownRunTarget } from "./settingsStore";

// useSettingsTabs は、設定のタブとその名前。Settings の画面と Menu で同じ並びと名前を出すために、ここで決める。
// リモートセッションを選んでいるあいだは、その接続名のタブが増える。
export function useSettingsTabs(): { tabs: { tab: SettingsTab; label: string }[]; remoteShown: boolean } {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  const tabs: { tab: SettingsTab; label: string }[] = [
    { tab: "preset", label: t("settings.tabPreset") },
    { tab: "thisMachine", label: t("settings.tabThisMachine") },
  ];
  if (runTarget !== null) tabs.push({ tab: "remote", label: runTarget });
  return { tabs, remoteShown: runTarget !== null };
}
