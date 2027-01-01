import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { holdDraftsForLock, releaseHeldDrafts } from "../routing/draftsAcrossLock";
import type { TerminalPalette } from "../terminal/paletteColors";
import { samplePalette } from "../testing/samplePalette";
import { saveBar, saveSettings, SettingsWithBar } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { useCustomPaletteDraft } from "./customPaletteDraft";
import { CustomPaletteDraftProvider } from "./CustomPaletteDraftProvider";
import { usePresetLibrarySync } from "./presetLibrary";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

// ユーザーが作った配色と、それを選ぶプリセットは、別々の要求で保存する。片方だけ保存できても、プリセットが無い配色を
// 指さないようにする。

const harbour = samplePalette("harbour", "Harbour");
const moss = samplePalette("moss", "Moss");

let server: ReturnType<typeof fakeSettingsServer>;
let storedPalettes: TerminalPalette[];
let refusePalettes: boolean;

beforeEach(() => {
  refusePalettes = false;
  storedPalettes = [harbour];
  server = fakeSettingsServer({ presets: [{ id: "default", terminal: { appearance: { palette: harbour.id } } }] }, {
    read: async () => ({ schemaVersion: 10, presets: [{ id: "default" }], terminalPalettes: structuredClone(storedPalettes) }),
    mutate: async (_path, init) => {
      if (refusePalettes) throw new Error("metadata_changed");
      storedPalettes = (JSON.parse(init.body as string) as { presets: TerminalPalette[] }).presets;
      return {};
    },
  });
});
afterEach(() => {
  releaseHeldDrafts();
  vi.restoreAllMocks();
});

const storedPalette = () => server.document().presets[0]?.terminal?.appearance?.palette;
const storedPaletteIds = () => storedPalettes.map((palette) => palette.id);

// refuseSettings は、配色の一覧は保存できるが、設定は保存できないようにする。
function refuseSettings() {
  const answer = vi.mocked(apiClient.mutate).getMockImplementation()!;
  vi.mocked(apiClient.mutate).mockImplementation(async (path, init, options) => {
    if (path.startsWith("/api/v1/settings")) throw new Error("metadata_changed");
    return answer(path, init, options);
  });
}

function PaletteEditor() {
  const { groupProps: { edit } } = useTerminalSettingsDraft("default");
  usePresetLibrarySync(true);
  const { change, unavailable } = useCustomPaletteDraft();
  return (
    <fieldset disabled={unavailable}>
      <button onClick={() => { change((current) => [...current, moss]); edit({ palette: moss.id }); }}>add moss and use it</button>
      <button onClick={() => { change(() => [moss]); edit({ palette: moss.id }); }}>replace harbour with moss</button>
    </fieldset>
  );
}

async function openEditor() {
  render(<SettingsWithBar><CustomPaletteDraftProvider><PaletteEditor /></CustomPaletteDraftProvider></SettingsWithBar>);
  await waitFor(() => expect(screen.getByRole("button", { name: "add moss and use it" })).toBeEnabled());
}

async function press(name: string) {
  await openEditor();
  fireEvent.click(screen.getByRole("button", { name }));
}

async function saveAndFail() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveBar()).toHaveTextContent("The settings could not be saved."));
}

describe("作った配色と、それを選ぶプリセットの保存", () => {
  it("配色を保存できなければ、プリセットも変えない", async () => {
    await press("add moss and use it");
    refusePalettes = true;

    await saveAndFail();

    expect(storedPalette()).toBe("harbour");
  });

  it("配色を差し替えてプリセットを保存できなければ、使っていた配色を残す", async () => {
    await press("replace harbour with moss");
    refuseSettings();

    await saveAndFail();

    expect(storedPalette()).toBe("harbour");
    expect(storedPaletteIds()).toContain("harbour");
  });

  it("どちらも保存できれば、消した配色も一覧から除く", async () => {
    await press("replace harbour with moss");

    await saveSettings();

    expect(storedPalette()).toBe("moss");
    expect(storedPaletteIds()).toEqual(["moss"]);
  });

  it("保存する前にロックしても、解除したあとの保存で、作った配色とそれを選ぶプリセットの両方を書く", async () => {
    await press("add moss and use it");
    expect(holdDraftsForLock()).toBe("nothing");
    cleanup();
    await openEditor();

    await saveSettings();

    expect(storedPalette()).toBe("moss");
    expect(storedPaletteIds()).toEqual(["harbour", "moss"]);
  });
});
