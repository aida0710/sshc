import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Tag } from "../ui/Tag";
import { presetName } from "./PresetPicker";
import { useScreenPreset } from "./screenPreset";
import { useSettings } from "./settingsStore";

// SettingScope is how far a setting reaches. Every place that shows a setting says it the same way, so a person
// knows what a change touches before making it.
// - allMachines: one value for every machine and preset (metadata.json settings).
// - preset: the machines that use that preset.
// - eachMachine: a value kept apart for each machine, shown for all of them at once (the list of machines).
// - thisMachine: this machine only, and not synchronized.
export type SettingScope = "allMachines" | "preset" | "eachMachine" | "thisMachine";

const scopeLabels: Record<Exclude<SettingScope, "preset">, MessageKey> = {
  allMachines: "settings.scopeAllMachines",
  eachMachine: "settings.scopeEachMachine",
  thisMachine: "settings.scopeThisMachine",
};

// useSettingScopeLabel names a scope. A preset is named, since which preset decides which machines change;
// presetId が無ければ画面が読むプリセットで、Settings の外の設定が書く先である。
export function useSettingScopeLabel(): (scope: SettingScope, presetId?: string) => string {
  const t = useTranslate();
  const settingsDocument = useSettings().document;
  const onScreen = useScreenPreset();
  return (scope, presetId) => {
    if (scope !== "preset") return t(scopeLabels[scope]);
    const preset = presetId === undefined ? onScreen : settingsDocument?.presets.find((candidate) => candidate.id === presetId);
    const name = preset === undefined ? t("settings.presetStandard") : presetName(preset, t("settings.presetStandard"));
    return t("settings.scopePreset", { name });
  };
}

export function SettingScopeTag({ scope, presetId }: { scope: SettingScope; presetId?: string }) {
  const label = useSettingScopeLabel();
  // プリセットの名前はユーザーが付けるので、長さが決まらない。
  return <Tag truncate={scope === "preset"}>{label(scope, presetId)}</Tag>;
}
