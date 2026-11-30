import { useEffect, useSyncExternalStore } from "react";
import { apiClient } from "../api/client";
import { engineApiBase } from "../api/remoteEngines";
import { putJSON } from "../api/guards";
import type { Metadata } from "../api/config";
import { validateOpenAPISchema } from "../api/validators.generated";
import { usePolling } from "../ui/usePolling";
import { presetInterfaceOf, updatePresetInterface, type InterfaceChange } from "./presetInterface";
import { useScreenPreset } from "./screenPreset";
import { currentSettings, useSettings, type InterfaceSettings, type SettingsDocument } from "./settingsStore";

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
  // update replaces the list and makes a settings preset take selected.
  update(next: Preset[], selected: string, settingsPresetId?: string): Promise<void>;
  // saveChosen keeps an edit in the preset a settings preset chose; build is given undefined when it chose
  // the defaults or a built-in preset, neither of which can change, and returns a new preset to keep the edit in.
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
// libraryBase は、プリセットを読み書きするエンジン（画面が描く設定と同じ、選んでいるリモートセッションのもの）の API。
let libraryBase = engineApiBase(null);
// refreshingBase は、読み取りの途中（refreshing）のエンジンの API。
let refreshingBase = libraryBase;

// A library whose screen is loaded later (the key bar's) registers after the first read, and cannot take the answer of
// one already under way. It is read at once, not at the next poll, so that the person's own preset shows with its screen.
function register(registration: Registration) {
  registrations.add(registration);
  if (syncing) void (refreshing ?? Promise.resolve()).then(() => syncing ? refreshPresetLibraries() : undefined);
}

export function createPresetLibrary<Preset extends LibraryPreset>({ endpoint, read, choice, builtIn = [] }: {
  // endpoint は、一覧を書く先。エンジンの API の下の道筋（/metadata/shortcuts）。
  endpoint: string;
  read: (metadata: Metadata) => Preset[] | undefined;
  choice: PresetChoice;
  // builtIn are presets that ship with sshc: a settings preset chooses one by id like a saved one, but they are not
  // in the list that is saved.
  builtIn?: readonly Preset[];
}): PresetLibrary<Preset> {
  let state: PresetLibraryState<Preset> = { presets: [], loading: true, busy: false, error: false };
  let revision = 0;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<PresetLibraryState<Preset>>) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const snapshot = () => state;

  // chosenId is the choice as stored, which may name a preset deleted since.
  const chosenId = (document: SettingsDocument | null, settingsPresetId?: string) =>
    presetInterfaceOf(document, settingsPresetId)[choice] ?? defaultPresetId;
  const savedIn = (presets: Preset[], id: string) => presets.find((preset) => preset.id === id);
  const chosenIn = (presets: Preset[], id: string) => savedIn(presets, id) ?? builtIn.find((preset) => preset.id === id);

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

  const select = (id: string, settingsPresetId?: string) =>
    updatePresetInterface((settings) => withPresetChoice(settings, choice, id), settingsPresetId);

  async function update(next: Preset[], selected: string, settingsPresetId?: string) {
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
    if (selected !== chosenId(currentSettings(), settingsPresetId)) await select(selected, settingsPresetId);
  }

  return {
    choice,
    usePresets(settingsPresetId, document) {
      const library = useSyncExternalStore(subscribe, snapshot);
      const saved = useSettings().document;
      const screen = useScreenPreset();
      const chosen = chosenId(document === undefined ? saved : document, settingsPresetId ?? screen.id);
      return { ...library, selected: chosenIn(library.presets, chosen) === undefined ? defaultPresetId : chosen };
    },
    useChosen(settingsPresetId, document) {
      const library = useSyncExternalStore(subscribe, snapshot);
      const saved = useSettings().document;
      const screen = useScreenPreset();
      return chosenIn(library.presets, chosenId(document === undefined ? saved : document, settingsPresetId ?? screen.id));
    },
    currentChosen: () => chosenIn(state.presets, chosenId(currentSettings())),
    update,
    async saveChosen(build, settingsPresetId) {
      const saved = savedIn(state.presets, chosenId(currentSettings(), settingsPresetId));
      const preset = build(saved);
      const next = saved === undefined ? [...state.presets, preset] : state.presets.map((p) => p.id === preset.id ? preset : p);
      await update(next, preset.id, settingsPresetId);
    },
  };
}

// refreshPresetLibraries reads the metadata once and gives every library its list. 別のエンジンの読み取りの途中で
// エンジンを替えたときは、その読み取りの答え（捨てられる）を待ってから、替えた先を読む。
export async function refreshPresetLibraries() {
  const base = libraryBase;
  if (refreshing !== null && refreshingBase === base) return;
  const read = (refreshing ?? Promise.resolve()).then(() => readPresetLibraries(base));
  refreshing = read;
  refreshingBase = base;
  try {
    await read;
  } finally {
    if (refreshing === read) refreshing = null;
  }
}

async function readPresetLibraries(base: string) {
  const finishers = [...registrations].map((registration) => registration.begin(generation)).filter((finish) => finish !== null);
  try {
    const metadata = validateOpenAPISchema<Metadata>("Metadata", await apiClient.read(`${base}/metadata`));
    finishers.forEach((finish) => finish(metadata));
  } catch { finishers.forEach((finish) => finish(null)); }
}

// usePresetLibrarySync keeps every library in step with the metadata while the vault is open (ready). runTarget は
// 画面が相手にするエンジン（選んでいるリモートセッション）で、替えたらそのエンジンのプリセットを読み直す。
export function usePresetLibrarySync(ready: boolean, runTarget: string | null = null) {
  useEffect(() => {
    if (!ready) return;
    libraryBase = engineApiBase(runTarget);
    ++generation;
    syncing = true;
    registrations.forEach((registration) => registration.setLoading());
    void refreshPresetLibraries();
    const refresh = () => { void refreshPresetLibraries(); };
    window.addEventListener("focus", refresh);
    return () => { ++generation; syncing = false; window.removeEventListener("focus", refresh); };
  }, [ready, runTarget]);
  usePolling(refreshPresetLibraries, { intervalMs: presetPollIntervalMs, enabled: ready, whileHidden: true });
}
