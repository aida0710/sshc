import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdDraftsForLock, releaseHeldDrafts } from "../routing/draftsAcrossLock";
import type { TerminalPalette } from "../terminal/paletteColors";
import { samplePalette } from "../testing/samplePalette";
import { discardSettings, saveBar, saveButton } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { usePresetLibrarySync } from "./presetLibrary";
import { SettingsPanel, type SettingsPanelApi } from "./SettingsPanel";

beforeEach(() => {
  fakeSettingsServer();
});
afterEach(() => {
  releaseHeldDrafts();
  vi.restoreAllMocks();
});

function TerminalSettingsPage() {
  usePresetLibrarySync(true);
  const api = { passwordVault: vi.fn().mockResolvedValue(vaultStatus()), localShellProfiles: vi.fn().mockResolvedValue({ profiles: [] }) };
  return <ToastProvider><SettingsPanel api={api as unknown as SettingsPanelApi} page="Terminal" /></ToastProvider>;
}

describe("Settings > Terminal の［表示］", () => {
  // 配色とフォントは、見本を並べる高い一覧なので、よく変えるフォントサイズがその下にあると、開いただけでは見えない。
  it("フォントサイズを先頭に置く", async () => {
    render(<TerminalSettingsPage />);

    const panel = await screen.findByRole("tabpanel");
    const shown = [...panel.querySelectorAll<HTMLElement>("[data-setting]")].map((row) => row.dataset.setting);
    expect(shown[0]).toBe("font-size");
    expect(within(panel).getByRole("textbox", { name: "Font size" })).toBeInTheDocument();
  });
});

describe("自作の配色の名前", () => {
  const harbour = samplePalette("harbour", "Harbour");
  const moss = samplePalette("moss", "Moss");

  // openPalettes は、stored の配色を保存してあり、そのうち最初の配色を選んでいる設定を開き、名前の欄を返す。
  async function openPalettes(stored: TerminalPalette[]) {
    fakeSettingsServer({ presets: [{ id: "default", terminal: { appearance: { palette: stored[0]!.id } } }] }, {
      read: async () => ({ schemaVersion: 10, presets: [{ id: "default" }], terminalPalettes: structuredClone(stored) }),
    });
    render(<TerminalSettingsPage />);
    const name = await screen.findByRole("textbox", { name: "Colour scheme name" });
    await vi.waitFor(() => expect(name).toBeEnabled());
    return name;
  }

  it("双方向制御文字があるあいだは保存を止め、理由を名前の欄のそばに出す", async () => {
    const name = await openPalettes([harbour]);

    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(saveButton()).toBeDisabled();
    expect(saveBar()).not.toHaveTextContent(/bidirectional control characters/);

    fireEvent.change(name, { target: { value: "dunlin" } });
    expect(name).toBeValid();
    expect(saveButton()).toBeEnabled();
  });

  it.each([
    { hiddenBy: "ほかの配色を選ぶ", hide: () => screen.getByRole("radio", { name: /Moss/ }) },
    { hiddenBy: "ほかのタブを開く", hide: () => screen.getByRole("tab", { name: "Behaviour" }) },
  ])("$hiddenByと、名前の欄が見えなくなるので、どの配色の名前かと理由を保存の帯に出す", async ({ hide }) => {
    const name = await openPalettes([harbour, moss]);
    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

    await userEvent.click(hide());

    expect(saveBar()).toHaveTextContent(/ops<U\+202E>dunlin.*bidirectional control characters/);
    expect(saveButton()).toBeDisabled();
  });

  it("保存してある名前に双方向制御文字があっても、配色を変えるまでは、ほかの設定を保存できる", async () => {
    const name = await openPalettes([{ ...harbour, name: "ops\u202edunlin" }]);
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(saveBar()).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: "Font size" }), { target: { value: "18" } });

    expect(saveButton()).toBeEnabled();
  });

  it("名前の誤りがあるままロックしても、配色の下書きは残るので、消えるとは伝えない", async () => {
    const name = await openPalettes([harbour]);
    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

    expect(holdDraftsForLock()).toBe("nothing");
  });

  it("変更を破棄すると、保存してある名前に戻り、誤りも消える", async () => {
    const name = await openPalettes([harbour]);
    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

    await discardSettings();

    expect(name).toHaveValue("Harbour");
    expect(name).toBeValid();
    expect(saveBar()).toBeNull();
  });
});
