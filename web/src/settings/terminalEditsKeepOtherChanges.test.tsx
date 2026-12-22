import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TerminalPalette } from "../terminal/paletteColors";
import { samplePalette } from "../testing/samplePalette";
import { discardSettings, saveBar, saveSettings, SettingsWithBar } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { useCustomPaletteDraft } from "./customPaletteDraft";
import { CustomPaletteDraftProvider } from "./CustomPaletteDraftProvider";
import { refreshPresetLibraries, usePresetLibrarySync } from "./presetLibrary";
import { refreshSettings, type SettingsPreset } from "./settingsStore";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

// 設定を編集しているあいだに、ほかのブラウザ・マシン・同期が同じ設定の別の部分を変えた場合。

const harbour = samplePalette("harbour", "Harbour");
const dunes = samplePalette("dunes", "Dunes");
const moss = samplePalette("moss", "Moss");

let server: ReturnType<typeof fakeSettingsServer>;
// storedPalettes は、sshc エンジンが持つ、ユーザーが作った配色の一覧。
let storedPalettes: TerminalPalette[];

beforeEach(() => {
  storedPalettes = [harbour, dunes];
  server = fakeSettingsServer({}, {
    read: async () => ({ schemaVersion: 10, presets: [{ id: "default" }], terminalPalettes: structuredClone(storedPalettes) }),
    mutate: async (_path, init) => {
      const { base, presets } = JSON.parse(init.body as string) as { base: TerminalPalette[]; presets: TerminalPalette[] };
      if (JSON.stringify(base) !== JSON.stringify(storedPalettes)) throw new Error("metadata_changed");
      storedPalettes = presets;
      return {};
    },
  });
});
afterEach(() => vi.restoreAllMocks());

// storedTerminal は、sshc エンジンが持つ、既定のプリセットのターミナルの設定。
const storedTerminal = () => server.document().presets[0]?.terminal;

async function changeTerminalElsewhere(terminal: NonNullable<SettingsPreset["terminal"]>) {
  server.document().presets = [{ id: "default", terminal }];
  await act(() => refreshSettings());
}

async function changePalettesElsewhere(palettes: TerminalPalette[]) {
  storedPalettes = palettes;
  await act(() => refreshPresetLibraries());
}

function TerminalEditor() {
  const { draft, groupProps: { edit } } = useTerminalSettingsDraft("default");
  return (
    <>
      <button onClick={() => edit({ copyOnSelect: false })}>stop copying</button>
      <button onClick={() => edit({ ligatures: true })}>use ligatures</button>
      <button onClick={() => edit({ statusLine: false })}>hide the status line</button>
      <output aria-label="terminal">{`webgl ${draft.webgl ? "on" : "off"}`}</output>
    </>
  );
}

function PaletteEditor() {
  usePresetLibrarySync(true);
  const { palettes, change, unavailable } = useCustomPaletteDraft();
  return (
    <fieldset disabled={unavailable}>
      <button onClick={() => change((current) => current.map((palette) => palette.id === harbour.id ? { ...palette, name: "Harbour at night" } : palette))}>rename harbour</button>
      <button onClick={() => change((current) => current.filter((palette) => palette.id !== dunes.id))}>delete dunes</button>
      <output aria-label="palettes">{palettes.map((palette) => palette.name).join(", ")}</output>
    </fieldset>
  );
}

async function renderPaletteEditor() {
  render(<SettingsWithBar><CustomPaletteDraftProvider><PaletteEditor /></CustomPaletteDraftProvider></SettingsWithBar>);
  await waitFor(() => expect(screen.getByRole("status", { name: "palettes" })).toHaveTextContent("Harbour, Dunes"));
}

it("編集中にほかで変わったターミナルの別の項目は、保存しても元に戻らない", async () => {
  render(<SettingsWithBar><TerminalEditor /></SettingsWithBar>);
  fireEvent.click(screen.getByRole("button", { name: "stop copying" }));

  await changeTerminalElsewhere({ webgl: false });
  expect(screen.getByRole("status", { name: "terminal" })).toHaveTextContent("webgl off");
  fireEvent.click(screen.getByRole("button", { name: "use ligatures" }));
  await saveSettings();

  expect(storedTerminal()).toEqual({ copyOnSelect: false, ligatures: true, webgl: false });
});

it("保存を待つあいだに変えた項目は、そのあとに別の項目を変えても残る", async () => {
  render(<SettingsWithBar><TerminalEditor /></SettingsWithBar>);
  const { apiClient } = await import("../api/client");
  const write = vi.mocked(apiClient.mutate).getMockImplementation()!;
  let finishWriting: () => void = () => undefined;
  vi.mocked(apiClient.mutate).mockImplementationOnce((path, init) => new Promise((resolve, reject) => {
    finishWriting = () => { void write(path, init).then(resolve, reject); };
  }));
  fireEvent.click(screen.getByRole("button", { name: "stop copying" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(apiClient.mutate).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "use ligatures" }));

  await act(async () => finishWriting());
  await waitFor(() => expect(storedTerminal()).toEqual({ copyOnSelect: false }));
  // 保存し終えた項目をほかのマシンが変えたら、次の保存で戻さない。
  await changeTerminalElsewhere({ webgl: false });
  fireEvent.click(screen.getByRole("button", { name: "hide the status line" }));
  await saveSettings();

  expect(storedTerminal()).toEqual({ ligatures: true, statusLine: false, webgl: false });
});

it("編集中にほかで足した配色は、保存しても消えない", async () => {
  await renderPaletteEditor();
  fireEvent.click(screen.getByRole("button", { name: "rename harbour" }));

  await changePalettesElsewhere([harbour, dunes, moss]);
  expect(screen.getByRole("status", { name: "palettes" })).toHaveTextContent("Harbour at night, Dunes, Moss");
  fireEvent.click(screen.getByRole("button", { name: "delete dunes" }));
  await saveSettings();

  expect(storedPalettes.map((palette) => palette.name)).toEqual(["Harbour at night", "Moss"]);
});

it("編集中にほかで消した配色は、手を付けていなければ戻らない", async () => {
  await renderPaletteEditor();
  fireEvent.click(screen.getByRole("button", { name: "rename harbour" }));

  await changePalettesElsewhere([harbour]);
  await saveSettings();

  expect(storedPalettes.map((palette) => palette.name)).toEqual(["Harbour at night"]);
});

it("ほかで足した配色は、変更を破棄しても一覧に残る", async () => {
  await renderPaletteEditor();
  fireEvent.click(screen.getByRole("button", { name: "rename harbour" }));
  await changePalettesElsewhere([harbour, dunes, moss]);

  await discardSettings();

  expect(screen.getByRole("status", { name: "palettes" })).toHaveTextContent("Harbour, Dunes, Moss");
  await waitFor(() => expect(saveBar()).toBeNull());
});
