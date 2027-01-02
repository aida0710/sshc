import { chooseRemoteEngineScreenPreset } from "../api/remoteEngines";
import {
  currentChosenScreenPresets,
  currentChosenScreenPresetsRead,
  keepChosenScreenPresets,
  useChosenScreenPresets,
  useChosenScreenPresetsRead,
} from "./remoteSessionScreenPresets";
import {
  currentShownRunTarget,
  chooseThisMachinePreset,
  currentThisMachineSettings,
  presetInUse,
  updateThisMachinePreset,
  useShownRunTarget,
  useThisMachineSettings,
  type SettingsDocument,
  type SettingsPreset,
  type UnsavedChange,
} from "./settingsStore";
import { currentTabRunTarget, useTabRunTarget } from "./tabRunTarget";

// 画面だけが読む設定（テーマ、さし色、リモートセッションの枠の色、ターミナルの表示と操作、タッチ操作、通知音
// など）を、どのプリセットから読むか。
//
// どのリモートセッションを選んでいても、このマシンのプリセットから読む。画面は接続先のものになるが、目の前の機器は
// このマシンで、見た目と操作はその機器に合わせたものだからである。接続先のプリセットのこの部分は読まない。
// このマシンの画面では、このマシンが使うプリセットから読む。リモートセッションでは、このマシンが接続先ごとに選んだ
// このマシンのプリセットから読み、接続先ごとに見た目を変えられる。選んでいないとき、選んだプリセットが消えた
// ときは、このマシンが使うプリセットから読む。選んだものは、このマシンのリモートセッションの一覧に残す
// （remoteSessionScreenPresets.ts）。
// sshc エンジンが読む設定（最大セッション数、開始フォルダ、SFTP の転送、Vault の自動ロック）は、どのときも
// エンジンが自分で使うプリセットのものが効く。

// screenPresetOf は、thisMachine（このマシンのエンジンの設定）のうち、画面だけが読む設定を読むプリセットである。
// runTarget は選んでいるリモートセッション（null はこのマシン）、chosen は、その ID から、このマシンが選んだ
// プリセットの id を引く。
export function screenPresetOf({ thisMachine, runTarget, chosen }: {
  thisMachine: SettingsDocument | null;
  runTarget: string | null;
  chosen: Readonly<Record<string, string>>;
}): SettingsPreset {
  if (runTarget === null) return presetInUse(thisMachine);
  return thisMachine?.presets.find((preset) => preset.id === chosen[runTarget]) ?? presetInUse(thisMachine);
}

// useScreenPreset は、画面だけが読む設定を読むプリセットである。選んだものが変われば読み直す。
export function useScreenPreset(): SettingsPreset {
  const thisMachine = useThisMachineSettings().document;
  const runTarget = useShownRunTarget();
  const chosen = useChosenScreenPresets();
  return screenPresetOf({ thisMachine, runTarget, chosen });
}

// currentScreenPreset は、React の外で読む useScreenPreset である。
export function currentScreenPreset(): SettingsPreset {
  return screenPresetOf({ thisMachine: currentThisMachineSettings(), runTarget: currentShownRunTarget(), chosen: currentChosenScreenPresets() });
}

// isScreenPresetSettled は、画面が読むプリセットが決まったか。起動してすぐは、このマシンの設定を読んでも、選んで
// いたリモートセッションに画面を切り替える前や、接続先ごとに選んだプリセットの一覧を読む前で、別のプリセットが
// 読まれる。そのあいだのプリセットを、画面が読むものとして覚えない（テーマ）ために使う。
export function isScreenPresetSettled(): boolean {
  const thisMachine = currentThisMachineSettings();
  if (thisMachine === null) return false;
  const startsOnThisMachine = currentShownRunTarget() === null && currentTabRunTarget() === null;
  return startsOnThisMachine || currentChosenScreenPresetsRead();
}

// useScreenPresetSettled は、isScreenPresetSettled を画面から読む。
export function useScreenPresetSettled(): boolean {
  useThisMachineSettings();
  useShownRunTarget();
  useTabRunTarget();
  useChosenScreenPresetsRead();
  return isScreenPresetSettled();
}

// chooseRemoteSessionPreset は、runTarget の接続先で、この画面が読むこのマシンのプリセットを presetId にする。
async function chooseRemoteSessionPreset(runTarget: string, presetId: string): Promise<void> {
  keepChosenScreenPresets(await chooseRemoteEngineScreenPreset(runTarget, presetId));
}

// chooseScreenPreset は、この画面が読むプリセットを presetId にする。このマシンの画面では、このマシンが使う
// プリセットを変える。リモートセッションでは、その接続先で読むプリセットとして覚える。
export function chooseScreenPreset(presetId: string): Promise<void> {
  const runTarget = currentShownRunTarget();
  return runTarget === null ? chooseThisMachinePreset(presetId) : chooseRemoteSessionPreset(runTarget, presetId);
}

// updateScreenPreset は、画面だけが読む設定を、この画面が読むプリセットに保存する。Settings の外の操作
// （ターミナルの［…］のタッチ操作、テーマの切り替え）が使う。
export function updateScreenPreset(change: (preset: SettingsPreset) => SettingsPreset, unsaved?: UnsavedChange): Promise<void> {
  return updateThisMachinePreset(currentScreenPreset().id, change, unsaved);
}
