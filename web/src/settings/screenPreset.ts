import { parseMachineStateJSON } from "./machineState";
import {
  currentSettings,
  currentShownRunTarget,
  currentThisMachineSettings,
  interfaceState,
  presetInUse,
  setInterfaceState,
  updatePreset,
  useSettings,
  useShownRunTarget,
  useThisMachineSettings,
  type SettingsDocument,
  type SettingsPreset,
} from "./settingsStore";

// 画面だけが読む設定（テーマ、さし色、リモートセッションの枠の色、ターミナルの表示と操作、タッチ操作、通知音
// など）を、どのプリセットから読むか。
//
// このマシンの画面では、このマシンが使うプリセットから読む。リモートセッションでは、画面は接続先のものになる
// が、目の前の機器は接続先とは違う（スマホで PC 向けのプリセットが効く）。そこで、このマシンが接続先ごとに選んだ
// 接続先のプリセットから読む。選んでいないとき、選んだプリセットが消えたときは、接続先が使うプリセットから読む。
// sshc エンジンが読む設定（最大セッション数、開始フォルダ、SFTP の転送、Vault の自動ロック）は、どのときも
// エンジンが自分で使うプリセットのものが効く。

const remoteSessionPresetsKey = "remoteSessionPresets";

// chosenRemoteSessionPresets は、接続名から、その接続先でこの画面が読むプリセットの id を引く。thisMachine は
// このマシンの設定で、選んだものはこのマシンの画面の状態に残す（同期はするが、このマシンのものとしてだけ使う）。
export function chosenRemoteSessionPresets(thisMachine: SettingsDocument | null): Record<string, string> {
  const kept = parseMachineStateJSON(interfaceState(thisMachine, remoteSessionPresetsKey), {});
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {};
  return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

// screenPresetOf は、shown（画面が描くエンジンの設定）のうち、画面だけが読む設定を読むプリセットである。
export function screenPresetOf({ shown, runTarget, thisMachine }: {
  shown: SettingsDocument | null;
  runTarget: string | null;
  thisMachine: SettingsDocument | null;
}): SettingsPreset {
  if (runTarget === null) return presetInUse(shown);
  const chosen = chosenRemoteSessionPresets(thisMachine)[runTarget];
  return shown?.presets.find((preset) => preset.id === chosen) ?? presetInUse(shown);
}

// useScreenPreset は、画面だけが読む設定を読むプリセットである。選んだものが変われば読み直す。
export function useScreenPreset(): SettingsPreset {
  const shown = useSettings().document;
  const runTarget = useShownRunTarget();
  const thisMachine = useThisMachineSettings().document;
  return screenPresetOf({ shown, runTarget, thisMachine });
}

// currentScreenPreset は、React の外で読む useScreenPreset である。
export function currentScreenPreset(): SettingsPreset {
  return screenPresetOf({ shown: currentSettings(), runTarget: currentShownRunTarget(), thisMachine: currentThisMachineSettings() });
}

// chooseRemoteSessionPreset は、runTarget の接続先で、この画面が読むプリセットを presetId にする。
export function chooseRemoteSessionPreset(runTarget: string, presetId: string): Promise<void> {
  const chosen = { ...chosenRemoteSessionPresets(currentThisMachineSettings()), [runTarget]: presetId };
  return setInterfaceState(remoteSessionPresetsKey, JSON.stringify(chosen));
}

// updateScreenPreset は、画面だけが読む設定を、この画面が読むプリセットに保存する。Settings の外の操作
// （ターミナルの［…］のタッチ操作、テーマの切り替え）が使う。
export function updateScreenPreset(change: (preset: SettingsPreset) => SettingsPreset): Promise<void> {
  return updatePreset(currentScreenPreset().id, change);
}
