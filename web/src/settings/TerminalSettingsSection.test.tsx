import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdDraftsForLock, releaseHeldDrafts } from "../routing/draftsAcrossLock";
import type { TerminalPalette } from "../terminal/paletteColors";
import { samplePalette } from "../testing/samplePalette";
import { discardSettings, saveBar, saveButton, saveSettings } from "../testing/settingsDraft";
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
  // mirage は、双方向制御文字を断る前に保存した配色。
  const mirage = samplePalette("mirage", "ops\u202edunlin");
  // stored は、sshc エンジンが持つ配色の一覧。
  let stored: TerminalPalette[];

  // openPalettes は、palettes の配色を保存してあり、そのうち最初の配色を選んでいる設定を開き、名前の欄を返す。
  async function openPalettes(palettes: TerminalPalette[]) {
    stored = palettes;
    fakeSettingsServer({ presets: [{ id: "default", terminal: { appearance: { palette: palettes[0]!.id } } }] }, {
      read: async () => ({ schemaVersion: 10, presets: [{ id: "default" }], terminalPalettes: structuredClone(stored) }),
      mutate: async (_path, init) => {
        stored = (JSON.parse(init.body as string) as { presets: TerminalPalette[] }).presets;
        return {};
      },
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

  it("保存してある名前に双方向制御文字があっても、名前を変えなければ、色を変えて保存できる", async () => {
    const name = await openPalettes([mirage]);
    expect(name).toBeValid();
    expect(name).toHaveAccessibleDescription("");

    fireEvent.change(screen.getByLabelText("Red"), { target: { value: "#ff0000" } });
    expect(name).toBeValid();
    await saveSettings();

    expect(stored).toEqual([{ ...mirage, colors: { ...mirage.colors, red: "#ff0000" } }]);
  });

  it("ほかの配色の保存してある名前に双方向制御文字があっても、選んでいる配色の名前を変えて保存できる", async () => {
    const name = await openPalettes([harbour, mirage]);

    fireEvent.change(name, { target: { value: "Pelican" } });
    await saveSettings();

    expect(stored.map((palette) => palette.name)).toEqual(["Pelican", mirage.name]);
  });

  it("保存してある名前に双方向制御文字があっても、名前を変えると、新しい名前を検査する", async () => {
    const name = await openPalettes([mirage]);

    fireEvent.change(name, { target: { value: `${mirage.name} 2` } });
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(saveButton()).toBeDisabled();

    fireEvent.change(name, { target: { value: "dunlin" } });
    expect(name).toBeValid();
    expect(saveButton()).toBeEnabled();
  });

  it.each([
    { original: "双方向制御文字のある名前", name: mirage.name, copy: "Copy of opsdunlin" },
    { original: "双方向制御文字しかない名前", name: "\u202e", copy: "Copy of Untitled colour scheme" },
  ])("$originalの配色を複製すると、コピーの名前からは取り除き、そのまま保存できる", async ({ name, copy }) => {
    await openPalettes([{ ...mirage, name }]);

    await userEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(screen.getByRole("textbox", { name: "Colour scheme name" })).toHaveValue(copy);
    await saveSettings();

    expect(stored.map((palette) => palette.name)).toEqual([name, copy]);
  });

  it.each([
    { taken: "ほかの自作の配色の名前（前後の空白と、大文字と小文字だけが違う）", entered: " moss " },
    { taken: "用意した配色の名前", entered: "dracula" },
    { taken: "アプリのテーマに従う配色の、ほかの言語の画面の名前", entered: "アプリのテーマに従う" },
  ])("$takenを入力しているあいだは保存を止め、理由を名前の欄のそばに出す", async ({ entered }) => {
    const name = await openPalettes([harbour, moss]);

    fireEvent.change(name, { target: { value: entered } });
    expect(name).toHaveAccessibleDescription(/A colour scheme with this name already exists/);
    expect(saveButton()).toBeDisabled();

    fireEvent.change(name, { target: { value: "dunlin" } });
    expect(name).toBeValid();
    expect(saveButton()).toBeEnabled();
  });

  it("保存してある名前がほかの配色と重複していても、名前を変えなければ、色を変えて保存できる", async () => {
    const copied = samplePalette("copied", "Dracula");
    const name = await openPalettes([copied, { ...copied, id: "again" }]);
    expect(name).toBeValid();

    fireEvent.change(screen.getByLabelText("Red"), { target: { value: "#ff0000" } });
    await saveSettings();

    expect(stored.map((palette) => [palette.name, palette.colors.red])).toEqual([["Dracula", "#ff0000"], ["Dracula", copied.colors.red]]);
  });

  it("2つの配色の名前を入れ替えて、まとめて保存できる", async () => {
    const name = await openPalettes([harbour, moss]);
    fireEvent.change(name, { target: { value: "Moss" } });
    await userEvent.click(screen.getAllByRole("radio", { name: /Moss/ })[1]!);
    fireEvent.change(screen.getByRole("textbox", { name: "Colour scheme name" }), { target: { value: "Harbour" } });

    await saveSettings();

    expect(stored.map((palette) => palette.name)).toEqual(["Moss", "Harbour"]);
  });

  // nameField は、選んでいる自作の配色の名前の欄。配色を足すと、足した配色が選ばれる。
  const nameField = () => screen.getByRole("textbox", { name: "Colour scheme name" });
  const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("同じ配色を2回複製すると、2つ目のコピーの名前に番号を付け、そのまま保存できる", async () => {
    await openPalettes([harbour]);
    await press("Duplicate");
    expect(nameField()).toHaveValue("Copy of Harbour");

    await userEvent.click(screen.getByRole("radio", { name: /^Harbour/ }));
    await press("Duplicate");
    expect(nameField()).toHaveValue("Copy of Harbour 2");
    await saveSettings();

    expect(stored.map((palette) => palette.name)).toEqual(["Harbour", "Copy of Harbour", "Copy of Harbour 2"]);
  });

  it("番号を付けて作った配色を消したあとに作る新しい配色には、残っている番号を使わない", async () => {
    await openPalettes([samplePalette("first", "Colour scheme 1"), samplePalette("second", "Colour scheme 2")]);
    await press("Delete");
    await press("New colour scheme");

    expect(nameField()).toHaveValue("Colour scheme 3");
  });

  it("用意した配色と同じ名前のファイルを取り込むと、番号を付けた名前になる", async () => {
    await openPalettes([harbour]);
    const ansi = Object.values(harbour.colors).slice(4).map((color, index) => `color${index} ${color}`);
    const file = new File([["background #101418", "foreground #d8dee9", ...ansi].join("\n")], "Dracula.conf", { type: "text/plain" }); // palette-exempt: ユーザーが選んだ色の例
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, file);

    await vi.waitFor(() => expect(nameField()).toHaveValue("Dracula 2"));
  });

  it("名前を消したまま2つの配色を保存すると、決まった名前が重複しないよう番号を付ける", async () => {
    const name = await openPalettes([harbour, moss]);
    fireEvent.change(name, { target: { value: "" } });
    await userEvent.click(screen.getByRole("radio", { name: /Moss/ }));
    fireEvent.change(nameField(), { target: { value: "" } });
    await saveSettings();

    expect(stored.map((palette) => palette.name)).toEqual(["Untitled colour scheme", "Untitled colour scheme 2"]);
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
