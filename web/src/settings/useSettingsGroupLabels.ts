import { useTranslate } from "../i18n/context";
import type { SettingsGroup } from "./settingsRoute";
import { useShownRunTarget } from "./settingsStore";

// useSettingsGroupLabels は、設定のグループの名前。Settings の一覧と Menu で同じ名前を出すために、ここで決める。
// engine は、選んでいるリモートセッションの接続名（選んでいなければ「このマシン」）。actions には名前が無い。
export function useSettingsGroupLabels(): Record<SettingsGroup, string | null> {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  return {
    shared: t("settings.scopeAllMachines"),
    screen: t("settings.groupScreen"),
    engine: runTarget ?? t("settings.groupThisMachine"),
    actions: null,
  };
}
