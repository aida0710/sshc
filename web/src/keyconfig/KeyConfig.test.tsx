import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsDraftProvider } from "../settings/SettingsDraftProvider";
import { SettingsSaveBar } from "../settings/SettingsSaveBar";
import { showRunTargetForTests } from "../settings/settingsStore";
import { renderSettings, saveBar, saveButton, saveSettings } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { KeyConfig } from "./KeyConfig";
import { defaultBindings, matchesShortcut, shortcutKey, shortcutsBlocked } from "./bindings";
import { currentBindings, refreshPresets, type Preset } from "./presets";

let presets: Preset[];
let failWrites: boolean;

// startServer は、ショートカットのプリセット（presets）を持つ sshc エンジンを、settings の設定で始める。
function startServer(settings: Parameters<typeof fakeSettingsServer>[0] = {}) {
  return fakeSettingsServer(settings, {
    read: async () => ({ schemaVersion: 10, presets: [{ id: "default" }], shortcutPresets: presets }),
    mutate: async (_path, init) => {
      if (failWrites) throw new Error("denied");
      presets = (JSON.parse(init?.body as string) as { presets: Preset[] }).presets;
      return {};
    },
  });
}

beforeEach(async () => {
  presets = [];
  failWrites = false;
  startServer();
  await refreshPresets();
});
afterEach(() => vi.restoreAllMocks());

describe("application shortcuts", () => {
  it("shows the paste defaults and preserves saved paste bindings", () => {
    renderSettings(<KeyConfig presetId="default" />);
    expect(screen.getByRole("button", { name: "Assign shortcut: Paste" })).toHaveTextContent("Ctrl+V / Win+V / Ctrl+Shift+V");
  });

  it("records, persists, disables and restores shortcuts without accepting duplicates", async () => {
    const view = renderSettings(<KeyConfig presetId="default" />);
    const assign = () => screen.getByRole("button", { name: "Assign shortcut: Command search" });
    fireEvent.click(assign());
    fireEvent.keyDown(assign(), { key: "f", ctrlKey: true });
    expect(assign()).toHaveAccessibleDescription(/Terminal search/);
    expect(currentBindings().palette).toEqual(defaultBindings.palette);
    fireEvent.keyDown(assign(), { key: "p", ctrlKey: true, shiftKey: true });
    expect(assign()).toHaveTextContent("Ctrl+Shift+P");
    expect(currentBindings().palette).toEqual(defaultBindings.palette);
    await saveSettings();
    expect(currentBindings().palette).toEqual(["Ctrl+Shift+P"]);
    view.unmount();
    renderSettings(<KeyConfig presetId="default" />);
    expect(assign()).toHaveTextContent("Ctrl+Shift+P");
    fireEvent.click(screen.getByRole("button", { name: "Clear shortcut: Command search" }));
    await saveSettings();
    expect(currentBindings().palette).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Actions for My key bindings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Back to the default bindings" }));
    expect(currentBindings().palette).toEqual([]);
    await userEvent.click(saveButton());
    await waitFor(() => expect(currentBindings()).toEqual(defaultBindings));
  });

  it("says beside the pressed key which action already has it, until another key is recorded", () => {
    renderSettings(<KeyConfig presetId="default" />);
    const assign = screen.getByRole("button", { name: "Assign shortcut: Next remote session" });
    fireEvent.click(assign);
    fireEvent.keyDown(assign, { key: "ArrowUp", altKey: true, shiftKey: true });

    const message = "Alt+Shift+↑ is already assigned to “Previous session”. Press another key, or clear that binding first.";
    const row = assign.closest<HTMLElement>("[data-field-row]")!;
    expect(within(row).getByText(message)).toBeVisible();
    expect(assign).toHaveAccessibleDescription(message);
    // 割り当ては変わらず、続けて別のキーを押せる。
    expect(saveBar()).toBeNull();
    expect(assign).toHaveTextContent("Press keys");

    fireEvent.keyDown(assign, { key: "F2" });
    expect(assign).toHaveTextContent("F2");
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("keeps the conflict on screen while the user goes to clear the other binding, and then takes the key", () => {
    renderSettings(<KeyConfig presetId="default" />);
    const assign = screen.getByRole("button", { name: "Assign shortcut: Command search" });
    fireEvent.click(assign);
    fireEvent.keyDown(assign, { key: "f", ctrlKey: true });
    fireEvent.blur(assign);
    expect(assign).toHaveAccessibleDescription(/already assigned to “Terminal search”/);

    fireEvent.click(screen.getByRole("button", { name: "Clear shortcut: Terminal search" }));
    expect(assign).not.toHaveAccessibleDescription();
    fireEvent.click(assign);
    fireEvent.keyDown(assign, { key: "f", ctrlKey: true });
    expect(assign).toHaveTextContent("Ctrl+F");
  });

  it("保存すると、割り当てずに終えたキーの断りを消す", async () => {
    renderSettings(<KeyConfig presetId="default" />);
    const search = screen.getByRole("button", { name: "Assign shortcut: Command search" });
    fireEvent.click(screen.getByRole("button", { name: "Clear shortcut: Paste" }));
    fireEvent.click(search);
    fireEvent.keyDown(search, { key: "f", ctrlKey: true });
    fireEvent.blur(search);
    expect(search).toHaveAccessibleDescription(/already assigned to “Terminal search”/);

    await saveSettings();

    await waitFor(() => expect(search).not.toHaveAccessibleDescription());
  });

  it("リモートセッションを選んでいても、使っているプリセットを直し、保存のたびに新しいプリセットを足さない", async () => {
    presets = [{ id: "mine", name: "Mine", bindings: defaultBindings }];
    const server = startServer({ presets: [{ id: "default", interface: { shortcutPreset: "mine" } }] });
    await refreshPresets();
    act(() => showRunTargetForTests("pelican"));
    // ショートカットのページは、リモートセッションを選んでいても、このマシンのプリセットを編集する。
    render(<SettingsDraftProvider library="thisMachine"><KeyConfig presetId="default" /><SettingsSaveBar /></SettingsDraftProvider>);

    for (const key of ["F2", "F4"]) {
      const assign = screen.getByRole("button", { name: "Assign shortcut: Open Home" });
      fireEvent.click(assign);
      fireEvent.keyDown(assign, { key });
      await saveSettings();
    }

    expect(presets.map(({ id, name }) => ({ id, name }))).toEqual([{ id: "mine", name: "Mine" }]);
    expect(presets[0]?.bindings.home).toEqual(["F4"]);
    expect(server.document().presets[0]?.interface?.shortcutPreset).toBe("mine");
  });

  it("records a function key with Shift and one past F12, and saves what it recorded", async () => {
    renderSettings(<KeyConfig presetId="default" />);
    const assign = () => screen.getByRole("button", { name: "Assign shortcut: Open Home" });
    fireEvent.click(assign());
    fireEvent.keyDown(assign(), { key: "F2", shiftKey: true });
    expect(assign()).toHaveTextContent("Shift+F2");
    fireEvent.click(assign());
    fireEvent.keyDown(assign(), { key: "F13" });
    await saveSettings();
    expect(currentBindings().home).toEqual(["F13"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not record Shift with an ordinary key, which is typing rather than a chord", () => {
    expect(shortcutKey(new KeyboardEvent("keydown", { key: "A", shiftKey: true }))).toBeNull();
    expect(shortcutKey(new KeyboardEvent("keydown", { key: "+", ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(shortcutKey(new KeyboardEvent("keydown", { key: "F1", shiftKey: true }))).toBe("Shift+F1");
  });

  it("reports a refused save and leaves current bindings intact", async () => {
    renderSettings(<KeyConfig presetId="default" />);
    failWrites = true;
    fireEvent.click(screen.getByRole("button", { name: "Clear shortcut: Command search" }));
    await userEvent.click(saveButton());
    await waitFor(() => expect(saveBar()).toHaveTextContent("The settings could not be saved."));
    expect(screen.getByRole("button", { name: "Reload" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Assign shortcut: Command search" })).toHaveTextContent("Unassigned");
    expect(currentBindings().palette).toEqual(defaultBindings.palette);
  });

  it("reflects shortcuts changed on another machine", async () => {
    renderSettings(<KeyConfig presetId="default" />);
    presets = [{ id: "work", name: "Work", bindings: { ...defaultBindings, palette: ["Alt+K"] } }];
    await act(async () => {
      await refreshPresets();
      fireEvent.change(screen.getByRole("combobox", { name: "Key bindings" }), { target: { value: "work" } });
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Assign shortcut: Command search" })).toHaveTextContent("Alt+K"));
  });

  it("ignores composing/plain keys and matches exact modifiers", () => {
    expect(shortcutKey(new KeyboardEvent("keydown", { key: "a" }))).toBeNull();
    expect(shortcutKey(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, isComposing: true }))).toBeNull();
    expect(matchesShortcut(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, altKey: true }), "palette", defaultBindings)).toBe(false);
    expect(matchesShortcut(new KeyboardEvent("keydown", { key: "K", metaKey: true }), "palette", defaultBindings)).toBe(true);
  });

  it.each([
    { isComposing: true },
    { isComposing: false, keyCode: 229 },
  ])("keeps recording through IME keys reported as %j", async (composition) => {
    renderSettings(<KeyConfig presetId="default" />);
    const assign = screen.getByRole("button", { name: "Assign shortcut: Open Home" });
    fireEvent.click(assign);
    for (const key of ["Escape", "Enter", "F2"]) {
      expect(fireEvent.keyDown(assign, { key, ...composition })).toBe(true);
      expect(shortcutKey(new KeyboardEvent("keydown", { key, ...composition }))).toBeNull();
      expect(shortcutsBlocked(new KeyboardEvent("keydown", { key, ...composition }))).toBe(true);
    }
    expect(saveBar()).toBeNull();

    fireEvent.keyDown(assign, { key: "F2" });
    await saveSettings();
    expect(currentBindings().home).toEqual(["F2"]);
  });

  it("lets shortcuts through while the only dialog left is in a section that is not shown", () => {
    render(<div style={{ display: "none" }}><div role="dialog" aria-modal="true" /></div>);
    expect(shortcutsBlocked(new KeyboardEvent("keydown"))).toBe(false);
  });

  it("keeps shortcuts out of modal dialogs and the binding editor", () => {
    const view = render(<div role="dialog" aria-modal="true" />);
    expect(shortcutsBlocked(new KeyboardEvent("keydown"))).toBe(true);
    view.unmount();
    renderSettings(<KeyConfig presetId="default" />);
    const button = screen.getByRole("button", { name: "Assign shortcut: Command search" });
    let blocked = false;
    button.addEventListener("keydown", (event) => { blocked = shortcutsBlocked(event); });
    fireEvent.keyDown(button, { key: "k", ctrlKey: true });
    expect(blocked).toBe(true);
  });
});

describe("ショートカットのプリセットの名前", () => {
  // savedName は、双方向制御文字を断る前に保存した名前。
  const savedName = "ops\u202edunlin";

  // openNameDialog は、savedName のプリセットを選んだ画面で、action の名前のダイアログを開く。
  async function openNameDialog(action: "Save a copy" | "Rename") {
    presets = [{ id: "mine", name: savedName, bindings: defaultBindings }];
    startServer({ presets: [{ id: "default", interface: { shortcutPreset: "mine" } }] });
    await refreshPresets();
    renderSettings(<KeyConfig presetId="default" />);
    fireEvent.click(screen.getByRole("button", { name: `Actions for ${savedName}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    const dialog = within(screen.getByRole("dialog"));
    return { name: dialog.getByLabelText("Name"), submit: () => fireEvent.click(dialog.getByRole("button", { name: action })) };
  }

  it.each(["Save a copy", "Rename"] as const)("［%s］では、双方向制御文字のある新しい名前を断り、理由を欄の下に出す", async (action) => {
    const { name, submit } = await openNameDialog(action);

    fireEvent.change(name, { target: { value: `${savedName} 2` } });
    submit();

    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(presets.map((preset) => preset.name)).toEqual([savedName]);
  });

  it("双方向制御文字のある保存済みの名前を変えずに確定すると、誤りを出さずに閉じる", async () => {
    const { submit } = await openNameDialog("Rename");

    submit();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(presets.map((preset) => preset.name)).toEqual([savedName]);
  });

  it("双方向制御文字のある保存済みの名前は、使用できる名前に変更できる", async () => {
    const { name, submit } = await openNameDialog("Rename");

    fireEvent.change(name, { target: { value: "dunlin" } });
    submit();

    await waitFor(() => expect(presets.map((preset) => preset.name)).toEqual(["dunlin"]));
  });

  it.each([
    { taken: "ほかのプリセットの名前（大文字と小文字だけが違う）", entered: "PELICAN" },
    { taken: "標準の割り当ての、画面に出ている名前", entered: "Default bindings" },
    { taken: "標準の割り当ての、ほかの言語の画面の名前", entered: "標準の割り当て" },
  ])("$takenでは複製せず、理由を欄の下に出す", async ({ entered }) => {
    presets = [{ id: "pelican", name: "pelican", bindings: defaultBindings }];
    await refreshPresets();
    renderSettings(<KeyConfig presetId="default" />);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Default bindings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save a copy" }));
    const dialog = within(screen.getByRole("dialog"));
    const name = dialog.getByLabelText("Name");

    fireEvent.change(name, { target: { value: entered } });
    fireEvent.click(dialog.getByRole("button", { name: "Save a copy" }));

    expect(name).toHaveAccessibleDescription(/Key bindings with this name already exist/);
    expect(presets.map((preset) => preset.name)).toEqual(["pelican"]);
  });

  it("標準の割り当てを変えて保存するとき、付ける名前がすでにあれば番号を付ける", async () => {
    presets = [{ id: "mine", name: "My key bindings", bindings: defaultBindings }];
    await refreshPresets();
    renderSettings(<KeyConfig presetId="default" />);
    fireEvent.click(screen.getByRole("button", { name: "Clear shortcut: Paste" }));
    await saveSettings();

    await waitFor(() => expect(presets.map((preset) => preset.name)).toEqual(["My key bindings", "My key bindings 2"]));
  });
});
