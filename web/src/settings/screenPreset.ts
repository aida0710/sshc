import { chooseRemoteEngineScreenPreset } from "../api/remoteEngines";
import { currentChosenScreenPresets, keepChosenScreenPresets, useChosenScreenPresets } from "./remoteSessionScreenPresets";
import {
  currentSettings,
  currentShownRunTarget,
  presetInUse,
  updatePreset,
  useSettings,
  useShownRunTarget,
  type SettingsDocument,
  type SettingsPreset,
} from "./settingsStore";

// 画面だけが読む設定（テーマ、さし色、リモートセッションの枠の色、ターミナルの表示と操作、タッチ操作、通知音
// など）を、どのプリセットから読むか。
//
// このマシンの画面では、このマシンが使うプリセットから読む。リモートセッションでは、画面は接続先のものになる
// が、目の前の機器は接続先とは違う（スマホで PC 向けのプリセットが効く）。そこで、このマシンが接続先ごとに選んだ
// 接続先のプリセットから読む。選んでいないとき、選んだプリセットが消えたときは、接続先が使うプリセットから読む。
// 選んだものは、このマシンのリモートセッションの一覧に残す（remoteSessionScreenPresets.ts）。設定の文書は接続先へ
// 取り次ぐ答えと同期するファイルの形なので、そこへ項目を足すと、古い sshc が読めなくなる。
// sshc エンジンが読む設定（最大セッション数、開始フォルダ、SFTP の転送、Vault の自動ロック）は、どのときも
// エンジンが自分で使うプリセットのものが効く。

// screenPresetOf は、shown（画面が描くエンジンの設定）のうち、画面だけが読む設定を読むプリセットである。
// chosen は、接続名から、このマシンが選んだプリセットの id を引く。
export function screenPresetOf({ shown, runTarget, chosen }: {
  shown: SettingsDocument | null;
  runTarget: string | null;
  chosen: Readonly<Record<string, string>>;
}): SettingsPreset {
  if (runTarget === null) return presetInUse(shown);
  return shown?.presets.find((preset) => preset.id === chosen[runTarget]) ?? presetInUse(shown);
}

// useScreenPreset は、画面だけが読む設定を読むプリセットである。選んだものが変われば読み直す。
export function useScreenPreset(): SettingsPreset {
  const shown = useSettings().document;
  const runTarget = useShownRunTarget();
  const chosen = useChosenScreenPresets();
  return screenPresetOf({ shown, runTarget, chosen });
}

// currentScreenPreset は、React の外で読む useScreenPreset である。
export function currentScreenPreset(): SettingsPreset {
  return screenPresetOf({ shown: currentSettings(), runTarget: currentShownRunTarget(), chosen: currentChosenScreenPresets() });
}

// chooseRemoteSessionPreset は、runTarget の接続先で、この画面が読むプリセットを presetId にする。
export async function chooseRemoteSessionPreset(runTarget: string, presetId: string): Promise<void> {
  keepChosenScreenPresets(await chooseRemoteEngineScreenPreset(runTarget, presetId));
}

// updateScreenPreset は、画面だけが読む設定を、この画面が読むプリセットに保存する。Settings の外の操作
// （ターミナルの［…］のタッチ操作、テーマの切り替え）が使う。
export function updateScreenPreset(change: (preset: SettingsPreset) => SettingsPreset): Promise<void> {
  return updatePreset(currentScreenPreset().id, change);
}
