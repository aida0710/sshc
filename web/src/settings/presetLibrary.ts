import { useEffect, useSyncExternalStore } from "react";
import { apiClient } from "../api/client";
import { engineApiBase } from "../api/remoteEngines";
import { putJSON } from "../api/guards";
import type { Metadata } from "../api/config";
import { unattendedRequest } from "../api/unattendedRequest";
import { validateOpenAPISchema } from "../api/validators.generated";
import type { MessageKey } from "../i18n/messages";
import { wordingInEveryLanguage } from "../i18n/wordingInEveryLanguage";
import { namesOfOthers, unusedNameFrom } from "../rules/duplicateNames";
import { usePolling } from "../ui/usePolling";
import { currentScreenInterface, presetInterfaceOf, updatePresetInterface, updateScreenInterface, useScreenInterface, type InterfaceChange } from "./presetInterface";
import { currentThisMachineSettings, useThisMachineSettings, type InterfaceSettings, type SettingsDocument } from "./settingsStore";

// A preset library is a list of named presets synced in the metadata (the shortcut presets, the key bar
// presets), of which each settings preset chooses one by id. Every library is read from one request for the
// metadata and saved with the list it was read as, so an edit made meanwhile on another device is refused
// rather than overwritten.

// defaultPresetId stands for a library's defaults, which are not a saved preset.
export const defaultPresetId = "default";

// Presets edited on another synced device arrive on the next push; a few seconds keeps the libraries in step
// without a request per keystroke.
const presetPollIntervalMs = 5_000;

export type LibraryPreset = { id: string; name: string };

export type PresetLibraryState<Preset> = { presets: Preset[]; loading: boolean; busy: boolean; error: boolean };

export type PresetLibrary<Preset extends LibraryPreset> = {
  // choice is the setting of a settings preset that holds its choice.
  choice: PresetChoice;
  // usePresets is the library and the preset a settings preset chose (the one this machine uses when
  // settingsPresetId is left out). presets holds the saved ones only. A choice of a deleted preset is shown as the
  // defaults, which are in force. document is the settings the choice is read from: the saved ones, or the settings
  // pages' draft.
  usePresets(settingsPresetId?: string, document?: SettingsDocument | null): PresetLibraryState<Preset> & { selected: string };
  // useChosen is the preset a settings preset chose, or undefined for the defaults.
  useChosen(settingsPresetId?: string, document?: SettingsDocument | null): Preset | undefined;
  // currentChosen is the preset in force on this machine, for handlers outside React.
  currentChosen(): Preset | undefined;
  // takenNames は、ownId のほかのプリセットが使っている名前。既定のもの（どの言語の画面の名前も）と、用意したものの名前を
  // 含む。ownId は、namesOfOthers と同じ。
  takenNames(ownId: string | undefined): string[];
  // update replaces the list and makes a settings preset take selected.
  update(next: Preset[], selected: string, settingsPresetId?: string): Promise<void>;
  // saveChosen keeps an edit in the preset a settings preset chose; build is given undefined when it chose
  // the defaults or a built-in preset, neither of which can change, and returns a new preset to keep the edit in.
  // 新しいプリセットの名前は sshc が付けたものなので、ほかのプリセットと同じなら番号を付ける。
  saveChosen(build: (chosen: Preset | undefined) => Preset, settingsPresetId?: string): Promise<void>;
};

export type PresetChoice = "shortcutPreset" | "keyBarPreset";

// withPresetChoice is a preset's screen settings choosing the preset id of a library.
export function withPresetChoice(settings: InterfaceSettings, choice: PresetChoice, id: string): InterfaceChange {
  return { ...settings, [choice]: id === defaultPresetId ? undefined : id };
}

type Registration = {
  // begin notes the library's state before the metadata is read; the returned function takes the metadata,
  // or null when the read failed, and keeps it only if nothing was saved meanwhile.
  begin(generation: number): ((metadata: Metadata | null) => void) | null;
  setLoading(): void;
};

const registrations = new Set<Registration>();
let generation = 0;
// syncing is whether the metadata may be read: the vault is open, and usePresetLibrarySync keeps the libraries in step.
let syncing = false;
// refreshing is the read under way, or null.
let refreshing: Promise<void> | null = null;
// libraryBase は、プリセットを読み書きするエンジンの API。どのリモートセッションを選んでいても、このマシンのもので
// ある。どれを使うかを選ぶ設定（画面だけが読む設定）を、このマシンのプリセットから読むためである。
const libraryBase = engineApiBase(null);

// A library whose screen is loaded later (the key bar's) registers after the first read, and cannot take the answer of
// one already under way. It is read at once, not at the next poll, so that the person's own preset shows with its screen.
function register(registration: Registration) {
  registrations.add(registration);
  if (syncing) void (refreshing ?? Promise.resolve()).then(() => syncing ? refreshPresetLibraries() : undefined);
}

// PresetList は、metadata に同期する名前の付いたプリセットの一覧そのもの（どれを使うかの選び方を持たない）。ユーザーが
// 作ったターミナルの配色のように、選ぶ欄がほかにある一覧が使う。
export type PresetList<Preset extends LibraryPreset> = {
  useList(): PresetLibraryState<Preset>;
  // currentList は、保存してある一覧。React の外で読む。
  currentList(): Preset[];
  // replace は、一覧を next に置き換えて保存する。読んだあとにほかの画面やマシンが保存していれば断られる。
  replace(next: Preset[]): Promise<void>;
};

export function createPresetList<Preset extends LibraryPreset>({ endpoint, read }: {
  // endpoint は、一覧を書く先。エンジンの API の下の道筋（/metadata/shortcuts）。
  endpoint: string;
  read: (metadata: Metadata) => Preset[] | undefined;
}): PresetList<Preset> {
  let state: PresetLibraryState<Preset> = { presets: [], loading: true, busy: false, error: false };
  let revision = 0;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<PresetLibraryState<Preset>>) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const snapshot = () => state;

  register({
    begin(atGeneration) {
      if (state.busy) return null;
      const atRevision = revision;
      return (metadata) => {
        if (atGeneration !== generation) return;
        if (metadata === null) { publish({ loading: false, error: true }); return; }
        if (atRevision !== revision) return;
        publish({ presets: read(metadata) ?? [], loading: false, error: false });
      };
    },
    setLoading() { publish({ loading: true }); },
  });

  return {
    useList: () => useSyncExternalStore(subscribe, snapshot),
    currentList: () => state.presets,
    async replace(next) {
      if (state.busy || state.loading || state.error) throw new Error("Presets are not ready; reload before saving");
      ++revision;
      publish({ busy: true });
      try {
        await putJSON(`${libraryBase}${endpoint}`, { base: state.presets, presets: next });
        publish({ presets: next });
      } catch (error) {
        publish({ error: true });
        throw error;
      } finally { publish({ busy: false }); }
    },
  };
}

export function createPresetLibrary<Preset extends LibraryPreset>({ endpoint, read, choice, defaultNameKey, maxNameLength, builtIn = [] }: {
  // endpoint は、一覧を書く先。エンジンの API の下の道筋（/metadata/shortcuts）。
  endpoint: string;
  read: (metadata: Metadata) => Preset[] | undefined;
  choice: PresetChoice;
  // defaultNameKey は、保存したプリセットではない既定のもの（defaultPresetId）を、画面に出す名前。
  defaultNameKey: MessageKey;
  // maxNameLength は、プリセットの名前の文字数の上限。
  maxNameLength: number;
  // builtIn are presets that ship with sshc: a settings preset chooses one by id like a saved one, but they are not
  // in the list that is saved.
  builtIn?: readonly Preset[];
}): PresetLibrary<Preset> {
  const list = createPresetList<Preset>({ endpoint, read });

  // idIn は、保存してある選択。そのあと消されたプリセットを指していることもある。
  const idIn = (settings: InterfaceSettings) => settings[choice] ?? defaultPresetId;
  // currentChosenId は、Settings のページが編集しているプリセット（settingsPresetId）か、無ければこの画面が選んだ
  // ものである。一覧と選択を書く先（libraryBase、updatePresetInterface）と同じ、このマシンの設定から読む。
  const currentChosenId = (settingsPresetId?: string) =>
    idIn(settingsPresetId === undefined ? currentScreenInterface() : presetInterfaceOf(currentThisMachineSettings(), settingsPresetId));
  const savedIn = (presets: Preset[], id: string) => presets.find((preset) => preset.id === id);
  const chosenIn = (presets: Preset[], id: string) => savedIn(presets, id) ?? builtIn.find((preset) => preset.id === id);

  // useChosenId は、currentChosenId を画面から読む。document は、Settings のページの下書き（無ければ保存したもの）。
  function useChosenId(settingsPresetId?: string, document?: SettingsDocument | null): string {
    const saved = useThisMachineSettings().document;
    const screen = useScreenInterface();
    return idIn(settingsPresetId === undefined ? screen : presetInterfaceOf(document === undefined ? saved : document, settingsPresetId));
  }

  const select = (id: string, settingsPresetId?: string) => {
    const change = (settings: InterfaceSettings) => withPresetChoice(settings, choice, id);
    return settingsPresetId === undefined ? updateScreenInterface(change) : updatePresetInterface(change, settingsPresetId);
  };

  const takenNames = (ownId: string | undefined) =>
    [...wordingInEveryLanguage(defaultNameKey), ...namesOfOthers([...builtIn, ...list.currentList()], ownId)];

  // withUnusedName は、sshc が名前を付けた新しいプリセットの名前を、ほかのプリセットと重複しないものにする。
  const withUnusedName = (preset: Preset): Preset =>
    ({ ...preset, name: unusedNameFrom(preset.name, { takenNames: takenNames(undefined), maxCharacters: maxNameLength }) });

  async function update(next: Preset[], selected: string, settingsPresetId?: string) {
    await list.replace(next);
    if (selected !== currentChosenId(settingsPresetId)) await select(selected, settingsPresetId);
  }

  return {
    choice,
    usePresets(settingsPresetId, document) {
      const library = list.useList();
      const chosen = useChosenId(settingsPresetId, document);
      return { ...library, selected: chosenIn(library.presets, chosen) === undefined ? defaultPresetId : chosen };
    },
    useChosen(settingsPresetId, document) {
      const library = list.useList();
      return chosenIn(library.presets, useChosenId(settingsPresetId, document));
    },
    currentChosen: () => chosenIn(list.currentList(), currentChosenId()),
    takenNames,
    update,
    async saveChosen(build, settingsPresetId) {
      const presets = list.currentList();
      const saved = savedIn(presets, currentChosenId(settingsPresetId));
      const preset = saved === undefined ? withUnusedName(build(undefined)) : build(saved);
      const next = saved === undefined ? [...presets, preset] : presets.map((p) => p.id === preset.id ? preset : p);
      await update(next, preset.id, settingsPresetId);
    },
  };
}

// refreshPresetLibraries は、metadata を1回読み、どの一覧にもその中身を渡す。
export async function refreshPresetLibraries() {
  if (refreshing !== null) return;
  const read = readPresetLibraries();
  refreshing = read;
  try {
    await read;
  } finally {
    if (refreshing === read) refreshing = null;
  }
}

async function readPresetLibraries() {
  const finishers = [...registrations].map((registration) => registration.begin(generation)).filter((finish) => finish !== null);
  try {
    const metadata = validateOpenAPISchema<Metadata>("Metadata", await apiClient.read(`${libraryBase}/metadata`, unattendedRequest));
    finishers.forEach((finish) => finish(metadata));
  } catch { finishers.forEach((finish) => finish(null)); }
}

// usePresetLibrarySync は、Vault が開いているあいだ（ready）、どの一覧も metadata に合わせ続ける。
export function usePresetLibrarySync(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    ++generation;
    syncing = true;
    registrations.forEach((registration) => registration.setLoading());
    void refreshPresetLibraries();
    const refresh = () => { void refreshPresetLibraries(); };
    window.addEventListener("focus", refresh);
    return () => { ++generation; syncing = false; window.removeEventListener("focus", refresh); };
  }, [ready]);
  usePolling(refreshPresetLibraries, { intervalMs: presetPollIntervalMs, enabled: ready, whileHidden: true });
}
