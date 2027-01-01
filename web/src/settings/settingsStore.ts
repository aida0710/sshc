import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { engineApiBase } from "../api/remoteEngines";
import { usePolling } from "../ui/usePolling";
import {
  createSettingsDocumentStore,
  standardPresetId,
  type GlobalSettings,
  type InterfaceStateKey,
  type MachineSettings,
  type SettingsDocument,
  type SettingsDocumentStore,
  type SettingsPart,
  type SettingsPreset,
  type SettingsState,
  type UnsavedChange,
} from "./settingsDocumentStore";

export {
  standardPresetId,
  type GlobalSettings,
  type InterfaceSettings,
  type InterfaceStateKey,
  type MachineSettings,
  type SettingsDocument,
  type SettingsPreset,
  type UnsavedChange,
} from "./settingsDocumentStore";

// 画面が描く設定と、このマシンの画面の状態。
//
// 設定の画面は、選んでいるリモートセッションのエンジンの設定を出し、変えたものもそのエンジンへ書く（useSettings）。
// 画面だけが読む設定（テーマ、言語、フォント、ターミナルの表示と操作。screenPreset.ts）は、どれを選んでいても、
// このマシンのエンジンのものを読む（useThisMachineSettings）。目の前の機器に合わせた設定だからである。このブラウザの
// 画面の並び（interface: SFTP のタブ、たたんだワークスペースなど）も、このマシンのエンジンに残す。どれを選んで
// いるかはタブごとに持ち、エンジンには最後に選んだものだけを残す（tabRunTarget.ts）。

// A setting changed on another synced machine arrives with the next sync; a few seconds keeps this browser in
// step without a request per keystroke.
const settingsPollIntervalMs = 5_000;

// thisMachineSettings は、このマシンのエンジンの設定。リモートセッションを選んでいないときは、画面もこれで描く。
const thisMachineSettings = createSettingsDocumentStore(engineApiBase(null));
// remoteSettings は、リモートセッションのエンジンの設定。一度読んだものは残し、切り替えて戻ったときにすぐ描く。
const remoteSettings = new Map<string, SettingsDocumentStore>();
// shownRunTarget は、画面が描く設定のエンジン。null はこのマシン。
let shownRunTarget: string | null = null;
const shownListeners = new Set<() => void>();

function settingsOf(runTarget: string | null): SettingsDocumentStore {
  if (runTarget === null) return thisMachineSettings;
  let store = remoteSettings.get(runTarget);
  if (store === undefined) {
    store = createSettingsDocumentStore(engineApiBase(runTarget));
    remoteSettings.set(runTarget, store);
  }
  return store;
}

function shownSettings(): SettingsDocumentStore {
  return settingsOf(shownRunTarget);
}

// subscribeShown は、画面が描く設定の変わり目と、その設定の中身の変わり目の両方を知らせる。
function subscribeShown(listener: () => void) {
  let unsubscribe = shownSettings().subscribe(listener);
  const switched = () => {
    unsubscribe();
    unsubscribe = shownSettings().subscribe(listener);
    listener();
  };
  shownListeners.add(switched);
  return () => {
    shownListeners.delete(switched);
    unsubscribe();
  };
}

function subscribeShownSwitch(listener: () => void) {
  shownListeners.add(listener);
  return () => {
    shownListeners.delete(listener);
  };
}

// useShownRunTarget は、画面が描いているエンジン（null はクライアント）である。画面の文に入れるマシンの名前
// （i18n/shownMachineWording.ts）も、これで決める。
export function useShownRunTarget(): string | null {
  return useSyncExternalStore(subscribeShownSwitch, () => shownRunTarget);
}

// currentShownRunTarget は、画面が描いているエンジン（null はこのマシン）である。React の外で読む。
export function currentShownRunTarget(): string | null {
  return shownRunTarget;
}

// showSettingsOf は、画面が描く設定を、runTarget のエンジンのもの（null はこのマシン）にする。読むのは
// useSettingsSync が行う。書きかけの変更は、始めたときのエンジンへ送る。
function showSettingsOf(runTarget: string | null): void {
  if (runTarget === shownRunTarget) return;
  shownRunTarget = runTarget;
  shownListeners.forEach((listener) => listener());
}

// useSettings は、設定の画面が出す設定（選んでいるリモートセッションのエンジンのもの）。
export function useSettings(): SettingsState {
  return useSyncExternalStore(subscribeShown, () => shownSettings().snapshot());
}

// SettingsLibrary は、設定の画面のページがどのエンジンの設定を読み書きするか。画面の設定のページはこのマシン、
// ほかのページは選んでいるリモートセッションのエンジン（選んでいなければこのマシン）である。
export type SettingsLibrary = "thisMachine" | "shownEngine";

// subscribeThisMachineSettings は、このマシンのエンジンの設定の変わり目を知らせる。React の外で読むコードも使う。
export function subscribeThisMachineSettings(listener: () => void): () => void {
  return thisMachineSettings.subscribe(listener);
}

// useSettingsOf は、library のエンジンの設定。
export function useSettingsOf(library: SettingsLibrary): SettingsState {
  return useSyncExternalStore(
    library === "thisMachine" ? subscribeThisMachineSettings : subscribeShown,
    () => (library === "thisMachine" ? thisMachineSettings : shownSettings()).snapshot(),
  );
}

// updatePresetOf は、library のエンジンのプリセットを1つ変える。設定の画面の下書きの保存が使う。
export function updatePresetOf(library: SettingsLibrary, id: string, change: (preset: SettingsPreset) => SettingsPreset): Promise<void> {
  return (library === "thisMachine" ? thisMachineSettings : shownSettings()).changePart(presetPart(id), change);
}

// useThisMachineSettings は、このマシンのエンジンの設定。画面だけが読む設定と、このマシンの画面の状態
// （interfaceState）を読むのに使う。
export function useThisMachineSettings(): SettingsState {
  return useSyncExternalStore(thisMachineSettings.subscribe, thisMachineSettings.snapshot);
}

// currentSettings is the document the screens are drawn with, for code outside React.
export function currentSettings(): SettingsDocument | null {
  return shownSettings().snapshot().document;
}

// thisMachineSettingsState は、React の外で読む useThisMachineSettings である。読めなかったかどうかも分かる。
export function thisMachineSettingsState(): SettingsState {
  return thisMachineSettings.snapshot();
}

// currentThisMachineSettings は、このマシンのエンジンの設定。まだ読んでいなければ null。
export function currentThisMachineSettings(): SettingsDocument | null {
  return thisMachineSettingsState().document;
}

// presetInUse is the preset this machine uses: the one the engine resolved, or the standard preset.
export function presetInUse(document: SettingsDocument | null): SettingsPreset {
  if (document === null) return { id: standardPresetId };
  return document.presets.find((preset) => preset.id === document.presetInUse)
    ?? document.presets.find((preset) => preset.id === standardPresetId)
    ?? { id: standardPresetId };
}

// refreshSettings は、このマシンの設定と、画面が描く設定（リモートセッションのもの）を読み直す。
export async function refreshSettings(): Promise<void> {
  await Promise.all([thisMachineSettings.refresh(), shownRunTarget === null ? undefined : shownSettings().refresh()]);
}

function isRead(state: SettingsState): boolean {
  return state.document !== null || state.loadFailed;
}

// useSettingsSync は、エンジンが使えるようになったら設定を読み、そのあとも読み直し続ける。runTarget は、画面が描く
// 設定のエンジン（選んでいるリモートセッション）で、描く前に切り替える。返すのは、起動してから、このマシンの設定と
// runTarget の設定を一度読み終えた（または読めなかった）か。アプリの枠は、最初の画面を既定の値で先に描かずにこれを
// 待つ。一度読み終えたら、リモートセッションを切り替えても待たない（画面を作り直さない）。
export function useSettingsSync(enabled: boolean, runTarget: string | null = null): boolean {
  useLayoutEffect(() => showSettingsOf(runTarget), [runTarget]);
  useEffect(() => {
    if (!enabled) return;
    void refreshSettings();
    const refresh = () => { void refreshSettings(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [enabled]);
  // 替えた先のリモートセッションの設定を読む。このマシンの設定は、どれを選んでも変わらないので読み直さない。離れた
  // エンジンの読み取りは終わらせる。答えないエンジンの答えを待つあいだ、次の読み直しも始まらないためである。
  useEffect(() => {
    if (!enabled || runTarget === null) return;
    const settings = settingsOf(runTarget);
    void settings.refresh();
    return () => settings.endRefresh();
  }, [enabled, runTarget]);
  usePolling(refreshSettings, { intervalMs: settingsPollIntervalMs, enabled, whileHidden: true });
  const thisMachine = useThisMachineSettings();
  const target = settingsOf(runTarget);
  const shown = useSyncExternalStore(target.subscribe, target.snapshot);
  const readOnce = useRef(false);
  if (isRead(thisMachine) && isRead(shown)) readOnce.current = true;
  return readOnce.current;
}

// presetPart は、設定のうち id のプリセットである。
function presetPart(id: string): SettingsPart<SettingsPreset> {
  return {
    read: (document) => document.presets.find((preset) => preset.id === id),
    place: (document, preset) => ({ ...document, presets: document.presets.map((candidate) => candidate.id === id ? preset : candidate) }),
    path: `/settings/presets/${encodeURIComponent(id)}`,
    body: (base, preset) => ({ base, preset }),
  };
}

// updateThisMachinePreset は、このマシンのエンジンのプリセットを1つ変える。Settings の外で、画面だけが読む設定を
// 変える操作（テーマの切り替え、ターミナルの［…］のタッチ操作）が使う。
export function updateThisMachinePreset(id: string, change: (preset: SettingsPreset) => SettingsPreset, unsaved?: UnsavedChange): Promise<void> {
  return thisMachineSettings.changePart(presetPart(id), change, unsaved);
}

const presetsPart: SettingsPart<SettingsPreset[]> = {
  read: (document) => document.presets,
  place: (document, presets) => ({
    ...document,
    presets,
    presetInUse: presets.some((preset) => preset.id === document.presetInUse) ? document.presetInUse : standardPresetId,
  }),
  path: "/settings/presets",
  body: (base, presets) => ({ base, presets }),
};

// updateThisMachinePresets は、このマシンのプリセットの一覧を置き換える（追加、名前の変更、削除）。プリセットは
// 画面の設定なので、どのリモートセッションを選んでいても、このマシンのものを変える。
export function updateThisMachinePresets(change: (presets: SettingsPreset[]) => SettingsPreset[]): Promise<void> {
  return thisMachineSettings.changePart(presetsPart, change);
}

const globalPart: SettingsPart<GlobalSettings> = {
  read: (document) => document.global,
  place: (document, settings) => ({ ...document, global: settings }),
  path: "/settings/global",
  body: (base, settings) => ({ base, settings }),
};

export function updateGlobalSettings(change: (settings: GlobalSettings) => GlobalSettings): Promise<void> {
  return shownSettings().changePart(globalPart, change);
}

// updateThisMachineGlobalSettings は、このマシンのエンジンの全体の設定を変える。画面の言語のように、画面だけが読む
// 全体の設定を Settings の外で変える操作が使う。
export function updateThisMachineGlobalSettings(change: (settings: GlobalSettings) => GlobalSettings, unsaved?: UnsavedChange): Promise<void> {
  return thisMachineSettings.changePart(globalPart, change, unsaved);
}

function machinePart(id: string): SettingsPart<MachineSettings> {
  return {
    read: (document) => document.machines.find((candidate) => candidate.id === id)?.settings,
    place: (document, settings) => ({
      ...document,
      presetInUse: id === document.machineId
        ? (document.presets.some((preset) => preset.id === settings.presetId) ? settings.presetId ?? standardPresetId : standardPresetId)
        : document.presetInUse,
      machines: document.machines.map((candidate) => candidate.id === id ? { ...candidate, settings } : candidate),
    }),
    path: `/settings/machines/${encodeURIComponent(id)}`,
    body: (base, settings) => ({ base, settings }),
  };
}

// updateMachine changes a machine's settings: its name, the preset it uses and its port.
export function updateMachine(id: string, change: (settings: MachineSettings) => MachineSettings, library: SettingsLibrary = "shownEngine"): Promise<void> {
  return (library === "thisMachine" ? thisMachineSettings : shownSettings()).changePart(machinePart(id), change);
}

// chooseThisMachinePreset は、このマシンが使うプリセットを presetId にする。
export function chooseThisMachinePreset(presetId: string): Promise<void> {
  const machineId = thisMachineSettings.snapshot().document?.machineId ?? "";
  return thisMachineSettings.changePart(machinePart(machineId), ({ presetId: _previous, ...machine }) =>
    presetId === standardPresetId ? machine : { ...machine, presetId });
}

// removeMachine takes a machine that is no longer used off the list.
export function removeMachine(id: string, library: SettingsLibrary = "shownEngine"): Promise<void> {
  return (library === "thisMachine" ? thisMachineSettings : shownSettings()).removeMachine(id);
}

// setInterfaceState は、このマシンの画面の状態を1つ残す（空の値は消す）。どのリモートセッションを選んでいても、
// このマシンのエンジンに書く。
export function setInterfaceState(key: InterfaceStateKey, value: string): Promise<void> {
  return thisMachineSettings.setInterfaceState(key, value);
}

// setTransfersStopped は、画面が相手にするエンジンの転送の待ち行列が、待っている転送を始めるかを決める。転送は、
// 選んでいるリモートセッションのエンジンが行う。
export function setTransfersStopped(stopped: boolean): Promise<void> {
  return shownSettings().setTransfersStopped(stopped);
}

// interfaceState は、このマシンの画面の状態を1つ読む。何も残していなければ ""。document は、このマシンの設定
// （useThisMachineSettings、currentThisMachineSettings）を渡す。
export function interfaceState(document: SettingsDocument | null, key: InterfaceStateKey): string {
  return document?.state.interface?.[key] ?? "";
}

// showRunTargetForTests は、テストで、選んでいるリモートセッション（null はこのマシン）を runTarget にする。アプリでは
// useSettingsSync が行う。
export function showRunTargetForTests(runTarget: string | null): void {
  showSettingsOf(runTarget);
}

// resetSettingsForTests forgets the documents, for tests that start each case from nothing. The screens are drawn
// with this machine's settings again.
export function resetSettingsForTests(document: SettingsDocument | null = null): void {
  remoteSettings.clear();
  shownRunTarget = null;
  thisMachineSettings.reset(document);
  shownListeners.forEach((listener) => listener());
}
