import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "../i18n/context";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../api/client";
import { fakeSettingsServer, settingsDocument, testMachineId } from "../testing/settingsServer";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { discardSettings, saveBar, saveButton, saveSettings, savingButton } from "../testing/settingsDraft";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { refreshSettings, resetSettingsForTests, type SettingsPreset } from "./settingsStore";
import { SettingsPanel } from "./SettingsPanel";
import type { SettingsPanelApi } from "./SettingsPanel";

let server: ReturnType<typeof fakeSettingsServer>;

beforeEach(() => {
  server = fakeSettingsServer();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function buildApi(overrides: Partial<SettingsPanelApi> = {}): SettingsPanelApi {
  return {
    passwordVault: vi.fn().mockResolvedValue(vaultStatus()),
    localShellProfiles: vi.fn().mockResolvedValue({
      profiles: [
        { id: "default", label: "bash (default)", path: "/bin/bash", arguments: [], default: true },
        { id: "fish", label: "fish", path: "/usr/bin/fish", arguments: [], default: false },
      ],
    }),
    changeMasterPassword: vi.fn().mockResolvedValue({ vault: vaultStatus() }),
    ...overrides,
  } as unknown as SettingsPanelApi;
}

async function fillMasterPassword(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Current master password"), "the old one is long");
  await user.type(screen.getByLabelText("New master password"), "the new one is long");
  await user.type(screen.getByLabelText("Confirm new master password"), "the new one is long");
}

// openTerminalTab moves Settings > Terminal to one of its tabs; on a computer each group of fields is a tab.
function openTerminalTab(region: HTMLElement, name: "Display" | "Connection" | "Behaviour") {
  fireEvent.click(within(region).getByRole("tab", { name }));
}

// presetSaved is the preset id as the engine keeps it after the writes so far.
function presetSaved(id = "default"): SettingsPreset | undefined {
  return server.document().presets.find((preset) => preset.id === id);
}

// withSettings starts the engine's settings from patch, as another machine left them.
function withSettings(patch: Parameters<typeof fakeSettingsServer>[0]) {
  vi.restoreAllMocks();
  server = fakeSettingsServer(patch);
}

// holdWrites keeps every settings write waiting until the test lets it through.
function holdWrites(): () => void {
  let release: () => void = () => undefined;
  const mutate = vi.mocked(apiClient.mutate).getMockImplementation();
  vi.mocked(apiClient.mutate).mockImplementation((path, init) => new Promise((resolve, reject) => {
    release = () => { void mutate?.(path, init).then(resolve, reject); };
  }));
  return () => release();
}

// refuseWrites answers every settings write with the engine's problem code.
function refuseWrites(code: string) {
  vi.mocked(apiClient.mutate).mockRejectedValue(new ApiError(code, 400, { code, message: "no" }));
}

describe("SettingsPanel", () => {
  it("renders only the selected settings page", () => {
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    expect(screen.getByRole("heading", { name: "Terminal" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Terminal" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Machines" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Notifications" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("says beside each page's name how far its settings reach", () => {
    const { rerender } = render(<SettingsPanel api={buildApi()} page="General" />);
    expect(screen.getByText("All machines")).toBeVisible();

    rerender(<SettingsPanel api={buildApi()} page="Terminal" />);
    expect(screen.getByText("Preset: Standard")).toBeVisible();

    rerender(<SettingsPanel api={buildApi()} page="Machines" />);
    expect(screen.getByText("Each machine")).toBeVisible();
  });

  it("lists the pages in the global settings, the preset being edited and the machines", () => {
    render(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);

    const navigation = screen.getByRole("navigation", { name: "Settings" });
    expect(within(navigation).getByText("Global")).toBeVisible();
    expect(within(navigation).getByRole("combobox", { name: "Preset to edit" })).toHaveValue("default");
    expect(within(navigation).getByText("In use here")).toBeVisible();
    expect(within(navigation).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "General", "Appearance", "Terminal", "SFTP", "Keyboard shortcuts", "Key bar", "Notifications", "Vault", "Machines", "Open connections",
    ]);
  });

  it("edits the preset chosen above the pages and offers to use it on this machine", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default" }, { id: "phone", name: "Phone", terminal: { maxSessions: 3 } }] });
    render(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });

    await user.selectOptions(within(navigation).getByRole("combobox", { name: "Preset to edit" }), "phone");
    const region = screen.getByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    expect(within(region).getByLabelText("Sessions open at once")).toHaveValue(3);
    await user.clear(within(region).getByLabelText("Sessions open at once"));
    await user.type(within(region).getByLabelText("Sessions open at once"), "4");
    // What acts on the saved presets waits until the changes are saved or discarded.
    expect(within(navigation).getByRole("button", { name: "Use on this machine" })).toBeDisabled();
    await saveSettings(user);
    expect(presetSaved("phone")?.terminal).toEqual({ maxSessions: 4 });
    expect(presetSaved("default")).toEqual({ id: "default" });

    await user.click(within(navigation).getByRole("button", { name: "Use on this machine" }));
    await waitFor(() => expect(server.document().machines[0]?.settings.presetId).toBe("phone"));
    expect(await within(navigation).findByText("In use here")).toBeVisible();
  });

  it("makes a new preset from the one open and names it", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default", terminal: { fontSize: 15 } }] });
    render(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });

    await user.click(within(navigation).getByRole("button", { name: "Actions for Standard" }));
    await user.click(screen.getByRole("menuitem", { name: "New preset" }));
    await user.type(screen.getByLabelText("Preset name"), "Phone");
    await user.click(screen.getByRole("button", { name: "New preset" }));

    await waitFor(() => expect(server.document().presets).toHaveLength(2));
    expect(server.document().presets[1]).toMatchObject({ name: "Phone", terminal: { fontSize: 15 } });
    expect(within(navigation).getByRole("combobox", { name: "Preset to edit" })).toHaveDisplayValue("Phone");
  });

  it("puts the preset picker above a preset page on a phone, where the list of pages is not shown", () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: true, media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    render(<SettingsPanel api={buildApi()} page="SFTP" onNavigatePage={vi.fn()} />);

    expect(screen.getByRole("combobox", { name: "Preset to edit" })).toBeVisible();
    // Above a page with a selector of its own, the two are told apart by their names.
    expect(screen.getByText("Preset to edit")).toBeVisible();
  });

  it("keeps the master password in a section of its own, marked as this machine's, apart from the auto-lock of the preset", () => {
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const master = screen.getByRole("region", { name: "Master password" });
    expect(within(master).getByRole("heading", { name: "Master password" })).toBeVisible();
    expect(within(master).getByText("This machine only")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "Vault auto-lock" })).queryByLabelText("Current master password")).toBeNull();
  });

  it("loads the twelve-hour default and saves a timed Vault lock in the preset being edited", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const mode = within(region).getByLabelText("Vault auto-lock");
    await waitFor(() => expect(mode).toBeEnabled());
    expect(mode).toHaveValue("idle");
    expect(within(region).getByLabelText("Time")).toHaveValue(12);
    expect(within(region).getByLabelText("Unit")).toHaveValue("hours");

    await user.clear(within(region).getByLabelText("Time"));
    await user.type(within(region).getByLabelText("Time"), "45");
    await user.selectOptions(within(region).getByLabelText("Unit"), "minutes");
    expect(presetSaved()?.vaultAutoLock).toBeUndefined();

    await saveSettings(user);
    expect(presetSaved()?.vaultAutoLock).toEqual({ mode: "idle", value: 45, unit: "minutes" });
  });

  it("shows a persistent warning and saves restart-only locking", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const mode = within(region).getByLabelText("Vault auto-lock");
    await waitFor(() => expect(mode).toBeEnabled());
    await user.selectOptions(mode, "restart");

    expect(within(region).queryByLabelText("Time")).toBeNull();
    expect(within(region).getByText(/remains unlocked until sshc is restarted/i)).toBeVisible();
    await saveSettings(user);
    expect(presetSaved()?.vaultAutoLock).toEqual({ mode: "restart" });
  });

  it("restores restart-only locking and refuses to save a duration outside 1 to 999", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default", vaultAutoLock: { mode: "restart" } }] });
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const mode = within(region).getByLabelText("Vault auto-lock");
    await waitFor(() => expect(mode).toHaveValue("restart"));
    await user.selectOptions(mode, "idle");
    await user.clear(within(region).getByLabelText("Time"));
    await user.type(within(region).getByLabelText("Time"), "1000");

    expect(within(region).getByText(/whole number from 1 to 999/i)).toBeVisible();
    expect(within(region).getByLabelText("Time")).toBeInvalid();
    expect(saveButton()).toBeDisabled();
    // Enter saves no more than the button does.
    await user.keyboard("{Enter}");
    expect(presetSaved()?.vaultAutoLock).toEqual({ mode: "restart" });
  });

  it("locks the auto-lock fields of a passwordless Vault, says why, and keeps the saved choice", () => {
    withSettings({ presets: [{ id: "default", vaultAutoLock: { mode: "idle", value: 30, unit: "minutes" } }] });
    render(<SettingsPanel passwordless api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    expect(within(region).getByLabelText("Vault auto-lock")).toBeDisabled();
    expect(within(region).getByLabelText("Time")).toHaveValue(30);
    expect(within(region).getByLabelText("Time")).toBeDisabled();
    expect(within(region).getByLabelText("Unit")).toBeDisabled();
    expect(within(region).getByText(/without a master password never locks automatically/i)).toBeVisible();
  });

  it("tells a passwordless Vault that auto-lock does not apply instead of warning about restart-only locking", () => {
    withSettings({ presets: [{ id: "default", vaultAutoLock: { mode: "restart" } }] });
    render(<SettingsPanel passwordless api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    expect(within(region).getByLabelText("Vault auto-lock")).toHaveValue("restart");
    expect(within(region).getByText(/without a master password never locks automatically/i)).toBeVisible();
    expect(within(region).queryByText(/remains unlocked until sshc is restarted/i)).toBeNull();
  });

  it("saves what was typed with Enter, in one write, and not before", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const time = within(region).getByLabelText("Time");
    await waitFor(() => expect(time).toBeEnabled());
    await user.clear(time);
    await user.type(time, "30");
    await user.tab();
    expect(server.writesTo("/api/v1/settings/presets/default")).toEqual([]);

    await user.click(time);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(saveBar()).toBeNull());
    expect(presetSaved()?.vaultAutoLock).toEqual({ mode: "idle", value: 30, unit: "hours" });
    expect(server.writesTo("/api/v1/settings/presets/default")).toHaveLength(1);
  });

  it("puts the saved values back when the changes are discarded", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);
    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const time = within(region).getByLabelText("Time");
    await user.clear(time);
    await user.type(time, "1000");
    await user.selectOptions(within(region).getByLabelText("Unit"), "minutes");

    await discardSettings(user);

    expect(time).toHaveValue(12);
    expect(within(region).getByLabelText("Unit")).toHaveValue("hours");
    expect(saveBar()).toBeNull();
    expect(server.requests).toEqual([]);
  });

  it("puts the bar away when a change is taken back by hand", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);
    const mode = within(screen.getByRole("region", { name: "Vault auto-lock" })).getByLabelText("Vault auto-lock");

    await user.selectOptions(mode, "restart");
    expect(saveBar()).not.toBeNull();
    await user.selectOptions(mode, "idle");
    expect(saveBar()).toBeNull();
  });

  it("asks before another preset is opened over unsaved changes, and keeps them when told to", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });
    render(<SettingsPanel api={buildApi()} page="SFTP" onNavigatePage={vi.fn()} />);
    const picker = screen.getByRole("combobox", { name: "Preset to edit" });
    const speed = screen.getByRole("spinbutton", { name: "Speed limit" });
    await user.clear(speed);
    await user.type(speed, "64");

    await user.selectOptions(picker, "phone");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep editing" }));
    expect(picker).toHaveValue("default");
    expect(speed).toHaveValue(64);

    await user.selectOptions(picker, "phone");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Discard" }));
    expect(picker).toHaveValue("phone");
    expect(screen.getByRole("spinbutton", { name: "Speed limit" })).toHaveValue(0);
    expect(server.requests).toEqual([]);
  });

  it("asks before leaving the page over unsaved changes, and goes on once they are discarded", async () => {
    const user = userEvent.setup();
    const navigation = captureNavigationBlocker();
    const onNavigateLocation = vi.fn();
    render(<SettingsPanel api={buildApi()} page="SFTP" onNavigationBlockerChange={navigation.onNavigationBlockerChange} onNavigateLocation={onNavigateLocation} />);
    expect(navigation.tryNavigate("/connections")).toBe(true);
    await user.selectOptions(screen.getByRole("combobox", { name: "Concurrent transfers" }), "5");

    expect(navigation.tryNavigate("/connections")).toBe(false);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Discard" }));

    expect(onNavigateLocation).toHaveBeenCalledWith("/connections");
    expect(screen.getByRole("combobox", { name: "Concurrent transfers" })).toHaveValue("2");
    expect(server.requests).toEqual([]);
  });

  it("keeps what could not be saved, says why, and saves the rest", async () => {
    const user = userEvent.setup();
    const laptop = "1111111111111111111111111111111a";
    withSettings({
      presets: [{ id: "default" }],
      machines: [
        { id: testMachineId, settings: { name: "desk" }, facts: { os: "linux" } },
        { id: laptop, settings: { name: "laptop" }, facts: { os: "darwin" } },
      ],
    });
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    const [deskPort, laptopPort] = screen.getAllByRole("spinbutton", { name: "Port" });
    await user.type(deskPort!, "50001");
    await user.type(laptopPort!, "50002");
    const mutate = vi.mocked(apiClient.mutate).getMockImplementation();
    vi.mocked(apiClient.mutate).mockImplementation((path, init) => path.endsWith(laptop)
      ? Promise.reject(new ApiError("disk_full", 500, null))
      : mutate!(path, init));

    await user.click(saveButton());

    await waitFor(() => expect(saveBar()).toHaveTextContent("The settings could not be saved."));
    expect(server.document().machines.map((machine) => machine.settings.port)).toEqual([50001, undefined]);
    expect(laptopPort).toHaveValue(50002);
  });

  it("keeps the notification sound and volume in the preset being edited", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Notifications" />);
    const region = screen.getByRole("region", { name: "Notifications" });

    await user.selectOptions(within(region).getByLabelText("Notification sound"), "pulse");
    fireEvent.change(within(region).getByLabelText("Notification volume"), { target: { value: "35" } });

    await saveSettings(user);
    expect(presetSaved()?.interface?.notificationSound).toEqual({ sound: "pulse", volume: 35 });
  });

  it("does not accept terminal edits before the settings arrive", async () => {
    resetSettingsForTests();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const region = screen.getByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    const sessions = within(region).getByLabelText("Sessions open at once");
    expect(sessions).toBeDisabled();
    expect(within(region).getByRole("status")).toHaveTextContent("Loading the settings…");

    resetSettingsForTests(settingsDocument({ presets: [{ id: "default", terminal: { maxSessions: 2 } }] }));
    await waitFor(() => expect(sessions).toBeEnabled());
    expect(sessions).toHaveValue(2);
  });

  it("says the terminal settings could not be read and keeps the fields closed", async () => {
    resetSettingsForTests();
    vi.mocked(apiClient.read).mockRejectedValue(new Error("engine restarting"));
    await refreshSettings();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const region = screen.getByRole("region", { name: "Terminal" });
    expect(within(region).getByRole("alert")).toHaveTextContent("Settings could not be loaded. They cannot be saved until they load.");
    openTerminalTab(region, "Connection");
    expect(within(region).getByLabelText("Sessions open at once")).toBeDisabled();
  });

  it("says the Vault auto-lock could not be read instead of loading for ever, and reads it again on Try again", async () => {
    const user = userEvent.setup();
    resetSettingsForTests();
    const read = vi.mocked(apiClient.read).getMockImplementation();
    vi.mocked(apiClient.read).mockRejectedValue(new Error("engine restarting"));
    await refreshSettings();
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    expect(within(region).queryByText("Loading the settings…")).toBeNull();
    expect(within(region).getByRole("alert")).toHaveTextContent("Settings could not be loaded.");

    vi.mocked(apiClient.read).mockImplementation(read!);
    await user.click(within(region).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(region).getByLabelText("Vault auto-lock")).toBeEnabled());
    expect(within(region).queryByRole("alert")).toBeNull();
  });

  it("saves the starting directory as it was written", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    await user.type(within(region).getByLabelText(/^Starting directory/), "~/work");
    expect(server.writesTo("/api/v1/settings/presets/default")).toEqual([]);

    await saveSettings(user);
    expect(presetSaved()?.terminal).toEqual({ startDirectory: "~/work" });
  });

  it("sends nothing for the fields left empty", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    await user.type(within(region).getByLabelText("Sessions open at once"), "4");
    await saveSettings(user);

    expect(presetSaved()?.terminal).toEqual({ maxSessions: 4 });
  });

  it("saves both scrollback scopes, shell profile and the JIS yen key, changed on two tabs", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    await waitFor(() => expect(within(region).getByLabelText("Engine replay buffer (KiB)")).toBeEnabled());
    await user.type(within(region).getByLabelText("Engine replay buffer (KiB)"), "64");
    await user.type(within(region).getByLabelText("Browser scrollback (lines)"), "12000");
    await user.type(within(region).getByLabelText("Terminals kept hidden"), "20");
    await user.click(within(region).getByRole("tab", { name: "Behaviour" }));
    await waitFor(() => expect(within(region).getByLabelText(/^Default local shell/)).toBeEnabled());
    await user.selectOptions(within(region).getByLabelText(/^Default local shell/), "fish");
    await user.click(within(region).getByRole("checkbox", { name: /Send the JIS/ }));
    await user.click(within(region).getByRole("checkbox", { name: /Use font ligatures/ }));
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({
      scrollbackBytes: 65536,
      browserScrollbackLines: 12000,
      retainedTerminals: 20,
      localShellProfile: "fish",
      jisYenBackslash: true,
      ligatures: true,
    }));
  });

  it("edits the chosen preset, with the engine's and the browser's limits apart and the global settings elsewhere", async () => {
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const terminal = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(terminal, "Connection");
    expect(within(terminal).getByLabelText("Engine replay buffer (KiB)")).toHaveAttribute("max", "4096");
    expect(within(terminal).getByLabelText("Browser scrollback (lines)")).toHaveAttribute("max", "100000");
    expect(within(terminal).getByLabelText("Sessions open at once")).toHaveAttribute("max", "200");
    expect(within(terminal).getByLabelText("Terminals kept hidden")).toHaveAttribute("max", "99");
    expect(within(terminal).queryByLabelText(/^Reconnect after a dropped connection/)).toBeNull();
  });

  it("shows both clipboard conveniences on by default and saves each disabled choice", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    const copy = within(region).getByRole("checkbox", { name: "Copy selected text automatically" });
    const paste = within(region).getByRole("checkbox", { name: "Paste with right click" });
    expect(copy).toBeChecked();
    expect(paste).toBeChecked();

    await user.click(copy);
    await user.click(paste);
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({ copyOnSelect: false, rightClickPaste: false }));
  });

  it("uses WebGL by default and persists an explicit disabled choice", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    const webgl = await within(region).findByRole("checkbox", { name: "Use WebGL rendering" });
    expect(webgl).toBeChecked();
    await user.click(webgl);
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({ webgl: false }));
  });

  it("loads explicitly disabled clipboard choices", async () => {
    withSettings({ presets: [{ id: "default", terminal: { copyOnSelect: false, rightClickPaste: false } }] });
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    await waitFor(() => expect(within(region).getByRole("checkbox", { name: "Copy selected text automatically" })).not.toBeChecked());
    expect(within(region).getByRole("checkbox", { name: "Paste with right click" })).not.toBeChecked();
  });

  it("shows the stored numbers and leaves the unset ones blank", async () => {
    withSettings({ presets: [{ id: "default", terminal: { maxSessions: 4 } }] });
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    await waitFor(() => expect(within(region).getByLabelText("Sessions open at once")).toHaveValue(4));
    expect(within(region).getByLabelText("Engine replay buffer (KiB)")).toHaveValue(null);
    openTerminalTab(region, "Behaviour");
    expect(within(region).getByLabelText(/^Starting directory/)).toHaveValue("");
  });

  it("shows the stored replay buffer in KiB and keeps saving it in bytes", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default", terminal: { scrollbackBytes: 65536 } }] });
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    const replayBuffer = within(region).getByLabelText("Engine replay buffer (KiB)");
    await waitFor(() => expect(replayBuffer).toHaveValue(64));

    await user.clear(replayBuffer);
    await user.type(replayBuffer, "128");
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({ scrollbackBytes: 131072 }));
  });

  it("says which number is out of range and what it accepts, without saving", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    const replayBuffer = within(region).getByLabelText("Engine replay buffer (KiB)");
    await waitFor(() => expect(replayBuffer).toBeEnabled());
    await user.type(replayBuffer, "8");

    expect(within(region).getByText("Enter a replay buffer from 16 to 4096 KiB.")).toBeVisible();
    expect(replayBuffer).toBeInvalid();
    expect(saveButton()).toBeDisabled();
    expect(presetSaved()?.terminal).toBeUndefined();
  });

  it("says in the bar which number is wrong while its tab is not the one open", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);
    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    await user.type(within(region).getByLabelText("Engine replay buffer (KiB)"), "8");
    expect(saveBar()).toHaveTextContent("Correct the fields to save");

    openTerminalTab(region, "Display");
    expect(saveBar()).toHaveTextContent("Enter a replay buffer from 16 to 4096 KiB.");
  });

  it("says which way the directory was refused", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);
    refuseWrites("start_directory_missing");

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    await user.type(within(region).getByLabelText(/^Starting directory/), "~/nowhere");
    await user.click(saveButton());

    expect(await screen.findByText("The specified directory does not exist.")).toBeVisible();
  });

  it("keeps what was typed on one tab while another is open, and saves both", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    const sessions = within(region).getByLabelText("Sessions open at once");
    await waitFor(() => expect(sessions).toBeEnabled());
    await user.type(sessions, "7");
    await user.click(within(region).getByRole("tab", { name: "Display" }));
    await user.type(within(region).getByLabelText("Font size"), "14");
    await user.click(within(region).getByRole("tab", { name: "Connection" }));

    expect(within(region).getByRole("tab", { name: "Connection" })).toHaveAttribute("aria-selected", "true");
    expect(within(region).getByLabelText("Sessions open at once")).toHaveValue(7);
    await saveSettings(user);
    expect(presetSaved()?.terminal).toEqual({ maxSessions: 7, fontSize: 14 });
  });

  it("opens the tab of the field a refused save is about", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);
    refuseWrites("start_directory_missing");

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    const directory = within(region).getByLabelText(/^Starting directory/);
    await waitFor(() => expect(directory).toBeEnabled());
    await user.type(directory, "~/nowhere");
    await user.click(within(region).getByRole("tab", { name: "Display" }));
    await user.click(saveButton());

    expect(await screen.findByText("The specified directory does not exist.")).toBeVisible();
    expect(within(region).getByRole("tab", { name: "Behaviour" })).toHaveAttribute("aria-selected", "true");
    expect(within(region).getByLabelText(/^Starting directory/)).toHaveValue("~/nowhere");
  });

  it("keeps the fields open while the changes are being saved, and says when they were", async () => {
    const user = userEvent.setup();
    render(<ToastProvider><SettingsPanel api={buildApi()} /></ToastProvider>);
    const release = holdWrites();

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Connection");
    const sessions = within(region).getByLabelText("Sessions open at once");
    await user.type(sessions, "3");
    await user.click(saveButton());

    expect(sessions).toBeEnabled();
    expect(savingButton()).toHaveAttribute("aria-busy", "true");
    release();
    expect(await screen.findByText("Saved your changes.")).toBeVisible();
    expect(saveBar()).toBeNull();
  });

  it("keeps what was typed while the changes before it were being saved", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="SFTP" />);
    const release = holdWrites();
    await user.selectOptions(screen.getByRole("combobox", { name: "Concurrent transfers" }), "5");
    await user.click(saveButton());
    const speed = screen.getByRole("spinbutton", { name: "Speed limit" });
    await user.clear(speed);
    await user.type(speed, "64");

    release();

    await waitFor(() => expect(presetSaved()?.fileTransfers).toEqual({ maxConcurrent: 5 }));
    expect(speed).toHaveValue(64);
    expect(saveBar()).toHaveTextContent("Unsaved changes");
  });

  it("saves not reconnecting as a global choice, not as an empty field", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="General" />);

    const region = screen.getByRole("region", { name: "General" });
    await user.selectOptions(within(region).getByLabelText(/^Reconnect after a dropped connection/), "0");
    await saveSettings(user);

    expect(server.document().global).toEqual({ terminal: { reconnect: 0 } });
  });

  it("loads a stored choice of never reconnecting", () => {
    withSettings({ global: { terminal: { reconnect: 0 } } });
    render(<SettingsPanel api={buildApi()} page="General" />);

    expect(within(screen.getByRole("region", { name: "General" })).getByLabelText(/^Reconnect after a dropped connection/)).toHaveValue("0");
  });

  it("turns OSC 52 on for every machine and leaves the language to the browser when asked", async () => {
    const user = userEvent.setup();
    withSettings({ global: { language: "en" } });
    render(<SettingsPanel api={buildApi()} page="General" />);
    const region = screen.getByRole("region", { name: "General" });

    await user.click(within(region).getByRole("checkbox", { name: "Allow writing to the clipboard" }));
    await user.selectOptions(within(region).getByLabelText("Display language"), "");
    await saveSettings(user);
    expect(server.document().global).toEqual({ terminal: { osc52: true } });
  });

  it("shows the chosen language only once it is saved, and the browser's once the choice is dropped", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
    render(<LanguageProvider><SettingsPanel api={buildApi()} page="General" /></LanguageProvider>);

    await user.selectOptions(screen.getByLabelText("Display language"), "ja");
    expect(screen.getByRole("region", { name: "General" })).toBeVisible();
    await user.click(saveButton());
    const language = await screen.findByLabelText("表示言語");

    await user.selectOptions(language, "");
    await user.click(within(saveBar()!).getByRole("button", { name: "保存" }));
    expect(await screen.findByLabelText("Display language")).toHaveValue("");
  });

  it("keeps session logs for every connection but those the rules leave out, and saves only rules the engine takes", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="General" />);
    const region = screen.getByRole("region", { name: "General" });
    expect(within(region).queryByRole("textbox", { name: "Connections not logged" })).not.toBeInTheDocument();

    await user.click(within(region).getByRole("checkbox", { name: "Save a log of each session to a file" }));
    const rules = await within(region).findByRole("textbox", { name: "Connections not logged" });
    await user.type(rules, "[[prod");
    expect(within(region).getByText("A line is not a pattern.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();

    await user.clear(rules);
    // Enter starts a line in a box of lines.
    await user.type(rules, "prod-*{Enter}!prod-web");
    await saveSettings(user);
    expect(server.document().global.terminal).toEqual({ sessionLog: true, sessionLogRules: "prod-*\n!prod-web" });
  });

  it("changes where a machine keeps its session logs, and offers nothing on a machine that keeps none", async () => {
    const user = userEvent.setup();
    const phone = "1111111111111111111111111111111b";
    withSettings({
      machines: [
        { id: testMachineId, settings: { name: "desk" }, facts: { os: "linux", sessionLogDirectory: "/home/aida/.local/state/sshc/session-logs" } },
        { id: phone, settings: { name: "phone" }, facts: { os: "android" } },
      ],
    });
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    const region = screen.getByRole("region", { name: "Machines" });

    await user.click(within(region).getByRole("button", { name: "Actions for phone" }));
    expect(screen.getByRole("menuitem", { name: "Change where logs are kept…" })).toBeDisabled();
    await user.keyboard("{Escape}");

    await user.click(within(region).getByRole("button", { name: "Actions for desk" }));
    await user.click(screen.getByRole("menuitem", { name: "Change where logs are kept…" }));
    const dialog = screen.getByRole("dialog", { name: "Where session logs are kept" });
    expect(dialog).toHaveTextContent("/home/aida/.local/state/sshc/session-logs");
    const folder = within(dialog).getByRole("textbox", { name: "Folder" });
    await user.type(folder, "logs");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter an absolute path or one that starts with ~/.")).toBeInTheDocument();
    await user.clear(folder);
    await user.type(folder, "~/session-logs");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.document().machines[0]?.settings).toEqual({ name: "desk", sessionLogDirectory: "~/session-logs" }));
  });

  it("lists this machine first and changes the preset and port of any machine", async () => {
    const user = userEvent.setup();
    const laptop = "1111111111111111111111111111111a";
    withSettings({
      presets: [{ id: "default" }, { id: "phone", name: "Phone" }],
      machines: [
        { id: testMachineId, settings: { name: "desk" }, facts: { os: "linux", version: "v0.59.0" } },
        { id: laptop, settings: { name: "laptop", port: 54447 }, facts: { os: "darwin" } },
      ],
    });
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    const region = screen.getByRole("region", { name: "Machines" });

    expect(within(region).getByText("This machine")).toBeVisible();
    expect(within(region).getByText("Linux · sshc 0.59.0")).toBeVisible();
    const [, laptopPreset] = within(region).getAllByRole("combobox", { name: "Preset" });
    await user.selectOptions(laptopPreset!, "phone");
    const [, laptopPort] = within(region).getAllByRole("spinbutton", { name: "Port" });
    await user.clear(laptopPort!);
    await user.type(laptopPort!, "80{Enter}");
    expect(laptopPort).toBeInvalid();
    expect(laptopPort).toHaveAccessibleDescription("Port: enter a whole number from 1024 to 65535.");
    expect(server.document().machines[1]?.settings).toEqual({ name: "laptop", port: 54447 });
    // A blank port is the engine's own choice.
    await user.clear(laptopPort!);
    await saveSettings(user);
    expect(server.document().machines[1]?.settings).toEqual({ name: "laptop", presetId: "phone" });
  });

  it("offers no port for the Android app, and names a machine called after its system as people know the system", () => {
    withSettings({
      presets: [{ id: "default" }],
      machines: [{ id: testMachineId, settings: { name: "android" }, facts: { os: "android", version: "v0.59.0" } }],
    });
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    const region = screen.getByRole("region", { name: "Machines" });

    expect(within(region).getByText("Android")).toBeVisible();
    expect(within(region).getByText("sshc 0.59.0")).toBeVisible();
    expect(within(region).queryByText(/Android · /u)).toBeNull();
    expect(within(region).queryByRole("spinbutton", { name: "Port" })).toBeNull();
    expect(within(region).queryByText("Port")).toBeNull();
    expect(within(region).queryByText(/54447/u)).toBeNull();
  });

  it("still offers the port of a PC from the Android app's list", () => {
    const laptop = "1111111111111111111111111111111a";
    withSettings({
      presets: [{ id: "default" }],
      machines: [
        { id: testMachineId, settings: { name: "android" }, facts: { os: "android" } },
        { id: laptop, settings: { name: "laptop", port: 54447 }, facts: { os: "darwin" } },
      ],
    });
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    const region = screen.getByRole("region", { name: "Machines" });

    expect(within(region).getAllByRole("spinbutton", { name: "Port" })).toHaveLength(1);
    expect(within(region).getByText(/54447/u)).toBeVisible();
  });

  it("does not offer to take this machine off the list", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Machines" />);

    await user.click(screen.getByRole("button", { name: "Actions for desk" }));

    expect(screen.getByRole("menuitem", { name: "Remove from the list" })).toBeDisabled();
  });

  it("requests browser notification permission from an explicit click and confirms delivery", async () => {
    const delivered: Array<{ title: string; options: NotificationOptions | undefined }> = [];
    class FakeNotification {
      static permission: NotificationPermission = "default";
      static requestPermission = vi.fn(async () => {
        FakeNotification.permission = "granted";
        return "granted" as const;
      });

      constructor(title: string, options?: NotificationOptions) {
        delivered.push({ title, options });
      }
    }
    vi.stubGlobal("Notification", FakeNotification);
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);

    const region = screen.getByRole("region", { name: "Notifications" });
    await user.click(within(region).getByRole("button", { name: "Enable notifications" }));

    await waitFor(() => expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1));
    // 許可されたことは、操作の上の文が言う（同じことを緑の知らせで重ねない）。
    expect(await within(region).findByText(/^Browser notifications are allowed\./)).toBeVisible();
    expect(within(region).getByRole("button", { name: "Send test notification" })).toBeVisible();
    expect(delivered).toEqual([{
      title: "sshc",
      options: {
        body: "Terminal and transfer notifications are ready.",
        tag: "sshc-notification-permission",
      },
    }]);
  });

  it("explains when browser notifications were blocked", () => {
    class FakeNotification {
      static permission: NotificationPermission = "denied";
      static requestPermission = vi.fn();
    }
    vi.stubGlobal("Notification", FakeNotification);
    render(<SettingsPanel api={buildApi()} />);

    const region = screen.getByRole("region", { name: "Notifications" });
    expect(within(region).getByText(/blocked for sshc/i)).toBeVisible();
    expect(within(region).queryByRole("button", { name: "Enable notifications" })).toBeNull();
  });

  it("validates, changes the local master password, and clears every field", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SettingsPanel api={api} />);
    await screen.findByRole("region", { name: "Master password" });

    await user.type(await screen.findByLabelText("Current master password"), "the old one is long");
    await user.type(screen.getByLabelText("New master password"), "the new one is long");
    expect(screen.getByRole("button", { name: "Change the master password" })).toBeDisabled();
    await user.type(screen.getByLabelText("Confirm new master password"), "the new one is long");
    await user.click(screen.getByRole("button", { name: "Change the master password" }));

    await waitFor(() =>
      expect(api.changeMasterPassword).toHaveBeenCalledWith("the old one is long", "the new one is long"),
    );
    expect((await screen.findByText(/remote snapshots were not rewritten/i)).closest("[role=\"status\"]")).not.toBeNull();
    expect(screen.getByLabelText("Current master password")).toHaveValue("");
    expect(screen.getByLabelText("New master password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm new master password")).toHaveValue("");
  });

  it("reports a wrong current password and keeps every field so it can be fixed without retyping", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi({
      changeMasterPassword: vi.fn().mockRejectedValue(new ApiError("wrong_passphrase", 403, null)),
    })} />);
    await screen.findByRole("region", { name: "Master password" });
    await fillMasterPassword(user);
    await user.click(screen.getByRole("button", { name: "Change the master password" }));

    expect(await screen.findByText("The current master password is incorrect. Nothing was changed.")).toBeInTheDocument();
    expect(screen.getByLabelText("Current master password")).toHaveValue("the old one is long");
    expect(screen.getByLabelText("New master password")).toHaveValue("the new one is long");
    expect(screen.getByLabelText("Confirm new master password")).toHaveValue("the new one is long");
  });

  it("says how to reduce the local backups when there are too many to re-encrypt", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi({
      changeMasterPassword: vi.fn().mockRejectedValue(new ApiError("vault_backups_too_many", 409, null)),
    })} />);
    await screen.findByRole("region", { name: "Master password" });
    await fillMasterPassword(user);
    await user.click(screen.getByRole("button", { name: "Change the master password" }));

    expect(await screen.findByText(/too many local backups.*Delete old folders from ~\/\.ssh\/sshc\/backups/)).toBeInTheDocument();
  });

  it("reports a generic master-password failure and keeps every field", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi({
      changeMasterPassword: vi.fn().mockRejectedValue(new Error("write failed")),
    })} />);
    await screen.findByRole("region", { name: "Master password" });
    await fillMasterPassword(user);
    await user.click(screen.getByRole("button", { name: "Change the master password" }));

    expect(await screen.findByText("The master password could not be changed.")).toBeInTheDocument();
    expect(screen.getByLabelText("Current master password")).toHaveValue("the old one is long");
    expect(screen.getByLabelText("New master password")).toHaveValue("the new one is long");
    expect(screen.getByLabelText("Confirm new master password")).toHaveValue("the new one is long");
    expect(screen.getByRole("button", { name: "Change the master password" })).toBeEnabled();
  });

  it("can reveal the new master password only on request", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} />);
    await screen.findByRole("region", { name: "Master password" });

    expect(screen.getByLabelText("New master password")).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Show New master password" }));
    expect(screen.getByLabelText("New master password")).toHaveAttribute("type", "text");
  });

  it("updates the terminal preview from the appearance controls", async () => {
    const user = userEvent.setup();
    const { container } = render(<SettingsPanel api={buildApi()} />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    // The fields open once the loaded settings are in the draft.
    await waitFor(() => expect(within(region).getByLabelText("Colour scheme")).toBeEnabled());
    await user.selectOptions(within(region).getByLabelText("Colour scheme"), "nord");
    await user.type(within(region).getByLabelText("Font size"), "16");

    const preview = container.querySelector("[data-terminal-preview]");
    expect(preview).toHaveAttribute("data-term-palette", "nord");
    expect(preview).toHaveStyle({ fontSize: "16px" });
  });

  it("shows every terminal group as its own card on a phone, without tabs", async () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    expect(within(region).queryByRole("tablist")).not.toBeInTheDocument();
    for (const heading of ["Startup", "Connection", "Display", "Behaviour"]) {
      expect(within(region).getByRole("region", { name: heading })).toBeVisible();
    }
    expect(within(region).getByLabelText(/^Starting directory/)).toBeInTheDocument();
    expect(within(region).getByRole("checkbox", { name: "Use WebGL rendering" })).toBeInTheDocument();
  });

  it("closes every open connection at once", async () => {
    const user = userEvent.setup();
    const closeAll = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsPanel
        api={buildApi()}
        terminalSessions={{
          sessions: [
            { id: "a", title: "one", kind: "shell", forwards: [] },
            { id: "b", title: "two", kind: "shell", forwards: [] },
          ] as never,
          busy: false,
          closeAll,
        }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Open connections" });
    expect(within(region).getByText("2 open")).toBeVisible();
    await user.click(within(region).getByRole("button", { name: "Close every connection" }));
    // The confirmation names the sessions it ends, not only how many.
    const listed = within(screen.getByRole("dialog")).getByRole("list", { name: "Sessions that end" });
    expect(within(listed).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["onelocalhost", "twolocalhost"]);
    await user.click(screen.getByRole("button", { name: "Close them all" }));

    expect(closeAll).toHaveBeenCalledTimes(1);
  });

  it("does not end every connection on the first press", async () => {
    const user = userEvent.setup();
    const closeAll = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsPanel
        api={buildApi()}
        terminalSessions={{
          sessions: [{ id: "a", title: "one", kind: "shell", forwards: [] }] as never,
          busy: false,
          closeAll,
        }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Open connections" });
    await user.click(within(region).getByRole("button", { name: "Close every connection" }));

    expect(closeAll).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("clears finished rows without asking", async () => {
    const user = userEvent.setup();
    const closeAll = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsPanel
        api={buildApi()}
        terminalSessions={{
          sessions: [
            { id: "a", title: "one", kind: "shell", forwards: [], exited: { code: 0, signal: "", at: "x" } },
          ] as never,
          busy: false,
          closeAll,
        }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Open connections" });
    await user.click(within(region).getByRole("button", { name: "Close every connection" }));

    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cannot be pressed when nothing is open", async () => {
    render(
      <SettingsPanel
        api={buildApi()}
        terminalSessions={{ sessions: [], busy: false, closeAll: vi.fn() }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Open connections" });
    expect(within(region).getByRole("button", { name: "Close every connection" })).toBeDisabled();
  });

  it("shows closing every connection as working until the sessions are closed", async () => {
    const user = userEvent.setup();
    let finishClosing: () => void = () => undefined;
    const closeAll = vi.fn(() => new Promise<void>((resolve) => {
      finishClosing = resolve;
    }));
    render(
      <SettingsPanel
        api={buildApi()}
        terminalSessions={{
          sessions: [
            { id: "a", title: "one", kind: "shell", forwards: [], exited: { code: 0, signal: "", at: "x" } },
          ] as never,
          busy: false,
          closeAll,
        }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Open connections" });
    const closeEvery = within(region).getByRole("button", { name: "Close every connection" });
    await user.click(closeEvery);

    expect(closeEvery).toHaveAttribute("aria-busy", "true");
    await user.click(closeEvery);
    expect(closeAll).toHaveBeenCalledTimes(1);
    finishClosing();
    await waitFor(() => expect(closeEvery).not.toHaveAttribute("aria-busy"));
  });

  it("does not show closing as working while another part of the app is busy with sessions", async () => {
    render(
      <SettingsPanel
        api={buildApi()}
        terminalSessions={{
          sessions: [{ id: "a", title: "one", kind: "shell", forwards: [] }] as never,
          busy: true,
          closeAll: vi.fn(),
        }}
      />,
    );

    const region = await screen.findByRole("region", { name: "Open connections" });
    const closeEvery = within(region).getByRole("button", { name: "Close every connection" });
    expect(closeEvery).toBeDisabled();
    expect(closeEvery).not.toHaveAttribute("aria-busy");
  });

  it("shows the master password change working until the vault answers", async () => {
    const user = userEvent.setup();
    let answer: (value: { vault: ReturnType<typeof vaultStatus> }) => void = () => undefined;
    const changeMasterPassword = vi.fn(() => new Promise<{ vault: ReturnType<typeof vaultStatus> }>((resolve) => {
      answer = resolve;
    }));
    render(<SettingsPanel api={buildApi({ changeMasterPassword })} />);
    await fillMasterPassword(user);
    const change = screen.getByRole("button", { name: "Change the master password" });
    await user.click(change);

    expect(change).toHaveAttribute("aria-busy", "true");
    answer({ vault: vaultStatus() });
    expect(await screen.findByText(/remote snapshots were not rewritten/i)).toBeVisible();
    expect(change).not.toHaveAttribute("aria-busy");
  });
});


it("removes password protection after verifying the current password", async () => {
  const api = buildApi();
  render(<SettingsPanel api={api} page="Vault" />);
  await userEvent.type(await screen.findByLabelText("Current master password"), "old password");
  await userEvent.click(screen.getByLabelText("Use without a password"));
  expect(screen.queryByLabelText("New master password")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Change the master password" }));
  await waitFor(() => expect(api.changeMasterPassword).toHaveBeenCalledWith("old password", ""));
});

it("adds a four-character password to a passwordless vault", async () => {
  const api = buildApi({ passwordVault: vi.fn().mockResolvedValue(vaultStatus({ passwordless: true })) });
  render(<SettingsPanel api={api} page="Vault" />);
  await waitFor(() => expect(api.passwordVault).toHaveBeenCalled());
  expect(screen.queryByLabelText("Current master password")).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("New master password"), "1234");
  await userEvent.type(screen.getByLabelText("Confirm new master password"), "1234");
  await userEvent.click(screen.getByRole("button", { name: "Change the master password" }));
  await waitFor(() => expect(api.changeMasterPassword).toHaveBeenCalledWith("", "1234"));
  expect(await screen.findByLabelText("Current master password")).toBeInTheDocument();
});

it("hides the current password immediately after removing protection", async () => {
  const status = vaultStatus({ passwordless: true });
  const api = buildApi({ changeMasterPassword: vi.fn().mockResolvedValue({ vault: status }) });
  const onVaultChanged = vi.fn();
  render(<SettingsPanel api={api} page="Vault" onVaultChanged={onVaultChanged} />);
  await userEvent.type(await screen.findByLabelText("Current master password"), "old password");
  await userEvent.click(screen.getByLabelText("Use without a password"));
  await userEvent.click(screen.getByRole("button", { name: "Change the master password" }));
  await waitFor(() => expect(onVaultChanged).toHaveBeenCalledWith(status));
  expect(screen.queryByLabelText("Current master password")).not.toBeInTheDocument();
});
