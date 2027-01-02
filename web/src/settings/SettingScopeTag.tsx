import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Tag } from "../ui/Tag";
import { presetName } from "./presetName";
import { useScreenPreset } from "./screenPreset";
import { useShownRunTarget, useThisMachineSettings } from "./settingsStore";

// SettingScope is how far a setting reaches. Every place that shows a setting says it the same way, so a person
// knows what a change touches before making it.
// - allMachines: one value for every machine and preset (metadata.json settings).
// - preset: the machines that use that preset.
// - eachPreset: preset と同じ範囲で、プリセットの名前はすぐ下の選ぶ欄が言う（スマホ）。
// - eachMachine: a value kept apart for each machine, shown for all of them at once (the list of machines).
// - thisMachine: this machine only, and not synchronized.
// - engine: 選んでいる sshc エンジンだけ。リモートセッションでは接続先、選んでいなければこのマシン。
export type SettingScope = "allMachines" | "preset" | "eachPreset" | "eachMachine" | "thisMachine" | "engine";

const scopeLabels: Record<Exclude<SettingScope, "preset" | "engine">, MessageKey> = {
  allMachines: "settings.scopeAllMachines",
  eachPreset: "settings.scopeEachPreset",
  eachMachine: "settings.scopeEachMachine",
  thisMachine: "settings.scopeThisMachine",
};

// useSettingScopeLabel names a scope. プリセットはこのマシンのもので、名前を添える。
// presetId が無ければ画面が読むプリセットで、Settings の外の設定が書く先である。
// engineName は、engine の範囲で名前を言うマシン。無ければ、画面が相手にしているエンジンである。
export function useSettingScopeLabel(): (scope: SettingScope, presetId?: string, engineName?: string) => string {
  const t = useTranslate();
  const settingsDocument = useThisMachineSettings().document;
  const runTarget = useShownRunTarget();
  const onScreen = useScreenPreset();
  return (scope, presetId, engineName) => {
    if (scope === "engine" && engineName !== undefined) return t("settings.scopeEngineNamed", { name: engineName });
    if (scope === "engine") return runTarget === null ? t("settings.scopeThisMachine") : t("settings.scopeEngineNamed", { name: runTargetName(runTarget) });
    if (scope !== "preset") return t(scopeLabels[scope]);
    const preset = presetId === undefined ? onScreen : settingsDocument?.presets.find((candidate) => candidate.id === presetId);
    const name = preset === undefined ? t("settings.presetStandard") : presetName(preset, t("settings.presetStandard"));
    return t("settings.scopePreset", { name });
  };
}

export function SettingScopeTag({ scope, presetId, engineName }: { scope: SettingScope; presetId?: string; engineName?: string | undefined }) {
  const label = useSettingScopeLabel();
  // プリセットの名前はユーザーが付けるので、長さが決まらない。
  return <Tag truncate={scope === "preset"}>{label(scope, presetId, engineName)}</Tag>;
}
