import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "../i18n/context";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../api/client";
import { fakeSettingsServer, settingsDocument, testMachineId } from "../testing/settingsServer";
import { showPhoneLayout } from "../testing/mouseDesktop";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { discardSettings, saveBar, saveButton, saveSettings, savingButton } from "../testing/settingsDraft";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { refreshSettings, resetSettingsForTests, showRunTargetForTests, type SettingsPreset } from "./settingsStore";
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

// openTerminalTab は、Settings > Terminal のタブを開く。PC では、欄のまとまりごとにタブになる。
function openTerminalTab(region: HTMLElement, name: "Display" | "Behaviour") {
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

// showRemoteSession は、このマシン（desk）からリモートセッション pelican を選んだ状態にする。pelican の sshc エンジンの
// 設定は remote で、このマシンの設定は thisMachine から始める。
async function showRemoteSession({ thisMachine = {}, remote = {} }: {
  thisMachine?: Parameters<typeof fakeSettingsServer>[0];
  remote?: Parameters<typeof settingsDocument>[0];
} = {}) {
  vi.restoreAllMocks();
  const remoteDocument = settingsDocument({ machineId: "22222222222222222222222222222222", ...remote });
  server = fakeSettingsServer(thisMachine, {
    read: async (path) => {
      if (path === "/api/v1/engines/pelican/settings") return structuredClone(remoteDocument);
      throw new Error(`unexpected read ${path}`);
    },
  });
  act(() => showRunTargetForTests("pelican"));
  await refreshSettings();
}

// expectInOrder は、nodes が画面にこの順で並んでいることを確かめる。
function expectInOrder(nodes: HTMLElement[]) {
  nodes.slice(1).forEach((node, index) => {
    expect(nodes[index]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
}

// 数の欄は、画面の設定（Terminal）と sshc エンジンの設定（Sessions）のページに分かれている。設定を読む前と読めなかった
// ときの扱いは、どちらのページでも同じである。
const numberFields = [
  { page: "Terminal", tab: "Behaviour", label: "Terminals kept hidden", stored: { retainedTerminals: 2 } },
  { page: "Sessions", tab: null, label: "Sessions open at once", stored: { maxSessions: 2 } },
] as const;

// numberFieldOf は、開いているページの数の欄。Terminal のページでは、欄のあるタブを先に開く。
function numberFieldOf({ page, tab, label }: (typeof numberFields)[number]): { region: HTMLElement; field: HTMLElement } {
  const region = screen.getByRole("region", { name: page });
  if (tab !== null) openTerminalTab(region, tab);
  return { region, field: within(region).getByLabelText(label) };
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

    rerender(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);
    expect(screen.getByText("Preset: Standard")).toBeVisible();

    rerender(<SettingsPanel api={buildApi()} page="Machines" />);
    expect(screen.getByText("Each machine")).toBeVisible();
  });

  it.each(["Terminal", "Sessions"] as const)("スマホでは、%s の名前の横のバッジを「プリセットごと」にし、プリセットの名前は選ぶ欄だけに出す", (page) => {
    showPhoneLayout();
    withSettings({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });
    render(<SettingsPanel api={buildApi()} page={page} onNavigatePage={vi.fn()} />);

    expect(screen.getByRole("combobox", { name: "Preset to edit" })).toHaveValue("default");
    expect(screen.getByText("Each preset")).toBeVisible();
    expect(screen.queryByText("Preset: Standard")).toBeNull();
  });

  it("lists the preset being edited first, then the pages of the screen, of the engine and of every machine", () => {
    render(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);

    const navigation = screen.getByRole("navigation", { name: "Settings" });
    const picker = within(navigation).getByRole("combobox", { name: "Preset to edit" });
    expect(picker).toHaveValue("default");
    expect(within(navigation).getByText("In use on this screen")).toBeVisible();
    expect(within(navigation).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Appearance", "Terminal", "Keyboard shortcuts", "Key bar", "Notifications", "Sessions", "SFTP", "Vault", "General", "Machines", "Open connections",
    ]);
    expectInOrder([
      within(navigation).getByText("Presets"),
      picker,
      within(navigation).getByText("Screen"),
      within(navigation).getByRole("link", { name: "Appearance" }),
      within(navigation).getByText("Engine"),
      within(navigation).getByRole("link", { name: "Sessions" }),
      within(navigation).getByText("All machines"),
      within(navigation).getByRole("link", { name: "General" }),
    ]);
    expect(within(navigation).getByRole("link", { name: "Terminal" })).toHaveAttribute("aria-current", "page");
    expect(within(navigation).getByRole("link", { name: "Sessions" })).toHaveAttribute("href", "/settings/sessions");
  });

  it("edits the preset chosen above the pages and offers to use it on this screen", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default" }, { id: "phone", name: "Phone", terminal: { fontSize: 13 } }] });
    render(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });

    await user.selectOptions(within(navigation).getByRole("combobox", { name: "Preset to edit" }), "phone");
    const region = screen.getByRole("region", { name: "Terminal" });
    expect(within(region).getByLabelText("Font size")).toHaveValue("13");
    await user.clear(within(region).getByLabelText("Font size"));
    await user.type(within(region).getByLabelText("Font size"), "14");
    // What acts on the saved presets waits until the changes are saved or discarded.
    expect(within(navigation).getByRole("button", { name: "Use on this screen" })).toBeDisabled();
    await saveSettings(user);
    expect(presetSaved("phone")?.terminal).toEqual({ fontSize: 14 });
    expect(presetSaved("default")).toEqual({ id: "default" });

    await user.click(within(navigation).getByRole("button", { name: "Use on this screen" }));
    await waitFor(() => expect(server.document().machines[0]?.settings.presetId).toBe("phone"));
    expect(await within(navigation).findByText("In use on this screen")).toBeVisible();
  });

  it("saves the engine's settings of this machine in the preset chosen above the pages too", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default" }, { id: "phone", name: "Phone", terminal: { maxSessions: 3 } }] });
    render(<SettingsPanel api={buildApi()} page="Sessions" onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });
    expect(screen.getByText("Preset: Standard")).toBeVisible();

    await user.selectOptions(within(navigation).getByRole("combobox", { name: "Preset to edit" }), "phone");
    expect(screen.getByText("Preset: Phone")).toBeVisible();
    const sessions = within(screen.getByRole("region", { name: "Sessions" })).getByLabelText("Sessions open at once");
    expect(sessions).toHaveValue("3");
    await user.clear(sessions);
    await user.type(sessions, "4");
    await saveSettings(user);

    expect(presetSaved("phone")?.terminal).toEqual({ maxSessions: 4 });
    expect(presetSaved("default")).toEqual({ id: "default" });
    expect(server.requests.map((request) => request.path)).toEqual(["/api/v1/settings/presets/phone"]);
  });

  it("says on this machine's Sessions that a remote session reads its own, and leads to the same page of the remote session", async () => {
    const user = userEvent.setup();
    await showRemoteSession();
    const onNavigatePage = vi.fn();
    render(<SettingsPanel api={buildApi()} page="Sessions" ofThisMachine onNavigatePage={onNavigatePage} />);

    expect(screen.getByText("These are the client's (desk) settings and do not apply to sessions on pelican. To change them for sessions on pelican, use Sessions of pelican.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open Sessions of pelican" }));
    expect(onNavigatePage).toHaveBeenCalledWith("/settings/sessions");
  });

  it.each([
    { name: "a page of the presets", page: "Terminal", ofThisMachine: false },
    { name: "the remote session's own Sessions", page: "Sessions", ofThisMachine: false },
    { name: "a page for every machine", page: "General", ofThisMachine: true },
  ] as const)("does not point to the remote session from $name", async ({ page, ofThisMachine }) => {
    await showRemoteSession();
    render(<SettingsPanel api={buildApi()} page={page} ofThisMachine={ofThisMachine} onNavigatePage={vi.fn()} />);

    expect(await screen.findByRole("region", { name: page })).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Loading the settings…")).toBeNull());
    expect(screen.queryByText(/do not apply to sessions on pelican/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Open .+ of pelican$/ })).toBeNull();
  });

  it("does not point anywhere from this machine's Sessions while no remote session is chosen", () => {
    render(<SettingsPanel api={buildApi()} page="Sessions" onNavigatePage={vi.fn()} />);

    expect(screen.getByRole("region", { name: "Sessions" })).toBeVisible();
    expect(screen.queryByText(/do not apply to sessions on/)).toBeNull();
  });

  it("saves this machine's Sessions in the preset chosen to edit, on this machine, while a remote session is chosen", async () => {
    const user = userEvent.setup();
    await showRemoteSession({
      thisMachine: { presets: [{ id: "default" }, { id: "phone", name: "Phone" }] },
      remote: { presets: [{ id: "default" }, { id: "phone", name: "Phone" }] },
    });
    render(<SettingsPanel api={buildApi()} page="Sessions" ofThisMachine onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });

    await user.selectOptions(within(navigation).getByRole("combobox", { name: "Preset to edit" }), "phone");
    expect(screen.getByText("Preset: Phone")).toBeVisible();
    await user.type(within(screen.getByRole("region", { name: "Sessions" })).getByLabelText("Sessions open at once"), "4");
    await saveSettings(user);

    // pelican の sshc エンジンへの書き込みは /api/v1/engines/pelican/… に行く。
    expect(server.requests.map((request) => request.path)).toEqual(["/api/v1/settings/presets/phone"]);
    expect(presetSaved("phone")?.terminal).toEqual({ maxSessions: 4 });
    expect(presetSaved("default")).toEqual({ id: "default" });
  });

  it("edits the preset the remote session uses on its own Sessions, named with the remote session, and offers no preset to choose", async () => {
    const user = userEvent.setup();
    await showRemoteSession({
      remote: { presets: [{ id: "default" }, { id: "wide", name: "Wide", terminal: { maxSessions: 9 } }], presetInUse: "wide" },
    });
    const written: { path: string; preset: unknown }[] = [];
    vi.mocked(apiClient.mutate).mockImplementation(async (path, init) => {
      const body = typeof init.body === "string" ? JSON.parse(init.body) as { preset?: unknown } : {};
      written.push({ path, preset: body.preset });
      return { transactionId: "test", written: [] };
    });
    render(<SettingsPanel api={buildApi()} page="Sessions" onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });

    expect(within(navigation).queryByRole("combobox", { name: "Preset to edit" })).toBeNull();
    expect(await screen.findByText("pelican's preset: Wide")).toBeVisible();
    const sessions = within(screen.getByRole("region", { name: "Sessions" })).getByLabelText("Sessions open at once");
    expect(sessions).toHaveValue("9");
    await user.clear(sessions);
    await user.type(sessions, "5");
    await user.click(saveButton());

    await waitFor(() => expect(written).toEqual([{
      path: "/api/v1/engines/pelican/settings/presets/wide",
      preset: { id: "wide", name: "Wide", terminal: { maxSessions: 5 } },
    }]));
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

  it("双方向制御文字のあるプリセットの名前では作成せず、理由を欄の下に出す", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" onNavigatePage={vi.fn()} />);
    const navigation = screen.getByRole("navigation", { name: "Settings" });
    await user.click(within(navigation).getByRole("button", { name: "Actions for Standard" }));
    await user.click(screen.getByRole("menuitem", { name: "New preset" }));
    const name = screen.getByLabelText("Preset name");

    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });
    await user.click(screen.getByRole("button", { name: "New preset" }));

    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(server.requests).toEqual([]);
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
    expect(within(master).getByText("The client only")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "Vault auto-lock" })).queryByLabelText("Current master password")).toBeNull();
  });

  it("loads the twelve-hour default and saves a timed Vault lock in the preset being edited", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const mode = within(region).getByLabelText("Vault auto-lock");
    await waitFor(() => expect(mode).toBeEnabled());
    expect(mode).toHaveValue("idle");
    expect(within(region).getByLabelText("Time until lock")).toHaveValue("12");
    expect(within(region).getByLabelText("Unit")).toHaveValue("hours");

    await user.clear(within(region).getByLabelText("Time until lock"));
    await user.type(within(region).getByLabelText("Time until lock"), "45");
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

    expect(within(region).queryByLabelText("Time until lock")).toBeNull();
    expect(within(region).getByText(/remains unlocked until sshc is restarted/i)).toBeVisible();
    await saveSettings(user);
    expect(presetSaved()?.vaultAutoLock).toEqual({ mode: "restart" });
  });

  it.each(["12-", "1e1", "1.5"])("自動ロックの時間に整数として読めない「%s」を入力すると、範囲外の数と同じ誤りを出し、保存させない", async (typed) => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Vault" />);
    const time = within(screen.getByRole("region", { name: "Vault auto-lock" })).getByLabelText("Time until lock");

    await user.clear(time);
    await user.type(time, typed);

    expect(time).toHaveDisplayValue(typed);
    expect(time).toHaveAccessibleDescription(/whole number from 1 to 999/i);
    expect(saveButton()).toBeDisabled();
  });

  it("restores restart-only locking and refuses to save a duration outside 1 to 999", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default", vaultAutoLock: { mode: "restart" } }] });
    render(<SettingsPanel api={buildApi()} page="Vault" />);

    const region = screen.getByRole("region", { name: "Vault auto-lock" });
    const mode = within(region).getByLabelText("Vault auto-lock");
    await waitFor(() => expect(mode).toHaveValue("restart"));
    await user.selectOptions(mode, "idle");
    await user.clear(within(region).getByLabelText("Time until lock"));
    await user.type(within(region).getByLabelText("Time until lock"), "1000");

    expect(within(region).getByText(/whole number from 1 to 999/i)).toBeVisible();
    expect(within(region).getByLabelText("Time until lock")).toBeInvalid();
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
    expect(within(region).getByLabelText("Time until lock")).toHaveValue("30");
    expect(within(region).getByLabelText("Time until lock")).toBeDisabled();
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
    const time = within(region).getByLabelText("Time until lock");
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
    const time = within(region).getByLabelText("Time until lock");
    await user.clear(time);
    await user.type(time, "1000");
    await user.selectOptions(within(region).getByLabelText("Unit"), "minutes");

    await discardSettings(user);

    expect(time).toHaveValue("12");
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
    const speed = screen.getByRole("textbox", { name: "Speed limit" });
    await user.clear(speed);
    await user.type(speed, "64");

    await user.selectOptions(picker, "phone");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep editing" }));
    expect(picker).toHaveValue("default");
    expect(speed).toHaveValue("64");

    await user.selectOptions(picker, "phone");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Discard" }));
    expect(picker).toHaveValue("phone");
    expect(screen.getByRole("textbox", { name: "Speed limit" })).toHaveValue("0");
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
    const [deskPort, laptopPort] = screen.getAllByRole("textbox", { name: "Port" });
    await user.type(deskPort!, "50001");
    await user.type(laptopPort!, "50002");
    const mutate = vi.mocked(apiClient.mutate).getMockImplementation();
    vi.mocked(apiClient.mutate).mockImplementation((path, init) => path.endsWith(laptop)
      ? Promise.reject(new ApiError("disk_full", 500, null))
      : mutate!(path, init));

    await user.click(saveButton());

    await waitFor(() => expect(saveBar()).toHaveTextContent("The settings could not be saved."));
    expect(server.document().machines.map((machine) => machine.settings.port)).toEqual([50001, undefined]);
    expect(laptopPort).toHaveValue("50002");
  });

  it("保存も設定の読み直しもできないと、失敗を伝え、未保存の変更を残す", async () => {
    const user = userEvent.setup();
    await showRemoteSession();
    render(<SettingsPanel api={buildApi()} page="SFTP" />);
    const speed = screen.getByRole("textbox", { name: "Speed limit" });
    await user.clear(speed);
    await user.type(speed, "500");
    const unreachable = new ApiError("remote_engine_unreachable", 502, null);
    vi.mocked(apiClient.mutate).mockRejectedValue(unreachable);
    vi.mocked(apiClient.read).mockRejectedValue(unreachable);

    await user.click(saveButton());

    await waitFor(() => expect(saveBar()).toHaveTextContent("The settings could not be saved."));
    expect(saveButton()).toBeEnabled();
    expect(speed).toHaveValue("500");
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

  it.each(numberFields)("does not accept edits on $page before the settings arrive", async (numberField) => {
    resetSettingsForTests();
    render(<SettingsPanel api={buildApi()} page={numberField.page} />);

    const { region, field } = numberFieldOf(numberField);
    expect(field).toBeDisabled();
    expect(within(region).getByRole("status")).toHaveTextContent("Loading the settings…");

    resetSettingsForTests(settingsDocument({ presets: [{ id: "default", terminal: numberField.stored }] }));
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue("2");
  });

  it.each(numberFields)("says on $page that the settings could not be read and keeps the fields closed", async (numberField) => {
    resetSettingsForTests();
    vi.mocked(apiClient.read).mockRejectedValue(new Error("engine restarting"));
    await refreshSettings();
    render(<SettingsPanel api={buildApi()} page={numberField.page} />);

    const { region, field } = numberFieldOf(numberField);
    expect(within(region).getByRole("alert")).toHaveTextContent("Settings could not be loaded. They cannot be saved until they load.");
    expect(field).toBeDisabled();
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
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    await user.type(within(region).getByLabelText(/^Starting directory/), "~/work");
    expect(server.writesTo("/api/v1/settings/presets/default")).toEqual([]);

    await saveSettings(user);
    expect(presetSaved()?.terminal).toEqual({ startDirectory: "~/work" });
  });

  it("sends nothing for the fields left empty", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    await user.type(within(region).getByLabelText("Sessions open at once"), "4");
    await saveSettings(user);

    expect(presetSaved()?.terminal).toEqual({ maxSessions: 4 });
  });

  it("saves the engine's replay buffer, the shell profile and how sessions are named, from Sessions", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    await waitFor(() => expect(within(region).getByLabelText("Engine replay buffer (KiB)")).toBeEnabled());
    await user.type(within(region).getByLabelText("Engine replay buffer (KiB)"), "64");
    await waitFor(() => expect(within(region).getByLabelText(/^Default local shell/)).toBeEnabled());
    await user.selectOptions(within(region).getByLabelText(/^Default local shell/), "fish");
    await user.selectOptions(within(region).getByLabelText(/^Session name/), "Shell title and command");
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({ scrollbackBytes: 65536, localShellProfile: "fish", preferGeneratedTitle: false }));
  });

  it("saves that reopening does not offer to resume Claude Code, from Sessions", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    const checkbox = within(region).getByRole("checkbox", { name: "Resume Claude Code in its conversation when reopening sessions" });
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({ restartPrograms: false }));
  });

  it("saves the browser's scrollback, the terminals kept hidden, the JIS yen key and ligatures, from Terminal", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    await waitFor(() => expect(within(region).getByLabelText("Browser scrollback (lines)")).toBeEnabled());
    await user.type(within(region).getByLabelText("Browser scrollback (lines)"), "12000");
    await user.type(within(region).getByLabelText("Terminals kept hidden"), "20");
    await user.click(within(region).getByRole("checkbox", { name: /Send the JIS/ }));
    await user.click(within(region).getByRole("checkbox", { name: /Use font ligatures/ }));
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({
      browserScrollbackLines: 12000,
      retainedTerminals: 20,
      jisYenBackslash: true,
      ligatures: true,
    }));
  });

  it("keeps what Sessions saved in the preset when Terminal saves the same preset after it", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SettingsPanel api={buildApi()} page="Sessions" />);
    await user.type(within(await screen.findByRole("region", { name: "Sessions" })).getByLabelText("Sessions open at once"), "4");
    await saveSettings(user);

    rerender(<SettingsPanel api={buildApi()} page="Terminal" />);
    await user.type(within(await screen.findByRole("region", { name: "Terminal" })).getByLabelText("Font size"), "14");
    await saveSettings(user);

    expect(presetSaved()?.terminal).toEqual({ maxSessions: 4, fontSize: 14 });
  });

  it("keeps the browser's limits on Terminal, and the engine's on Sessions with what every machine shares", async () => {
    const { rerender } = render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const terminal = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(terminal, "Behaviour");
    expect(within(terminal).getByLabelText("Browser scrollback (lines)")).toBeInTheDocument();
    expect(within(terminal).getByLabelText("Terminals kept hidden")).toBeInTheDocument();
    expect(within(terminal).queryByLabelText("Engine replay buffer (KiB)")).toBeNull();
    expect(within(terminal).queryByLabelText("Sessions open at once")).toBeNull();
    expect(within(terminal).queryByLabelText(/^Reconnect after a dropped connection/)).toBeNull();

    rerender(<SettingsPanel api={buildApi()} page="Sessions" />);
    const sessions = await screen.findByRole("region", { name: "Sessions" });
    expect(within(sessions).getByLabelText("Engine replay buffer (KiB)")).toBeInTheDocument();
    expect(within(sessions).getByLabelText("Sessions open at once")).toBeInTheDocument();
    expect(within(sessions).queryByLabelText("Browser scrollback (lines)")).toBeNull();
    expect(within(sessions).queryByLabelText("Terminals kept hidden")).toBeNull();
    expect(within(sessions).getByLabelText(/^Reconnect after a dropped connection/)).toBeVisible();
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
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    await waitFor(() => expect(within(region).getByLabelText("Sessions open at once")).toHaveValue("4"));
    expect(within(region).getByLabelText("Engine replay buffer (KiB)")).toHaveValue("");
    expect(within(region).getByLabelText(/^Starting directory/)).toHaveValue("");
  });

  it("shows the stored replay buffer in KiB and keeps saving it in bytes", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default", terminal: { scrollbackBytes: 65536 } }] });
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    const replayBuffer = within(region).getByLabelText("Engine replay buffer (KiB)");
    await waitFor(() => expect(replayBuffer).toHaveValue("64"));

    await user.clear(replayBuffer);
    await user.type(replayBuffer, "128");
    await saveSettings(user);

    await waitFor(() => expect(presetSaved()?.terminal).toEqual({ scrollbackBytes: 131072 }));
  });

  it("says which number is out of range and what it accepts, without saving", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = await screen.findByRole("region", { name: "Sessions" });
    const replayBuffer = within(region).getByLabelText("Engine replay buffer (KiB)");
    await waitFor(() => expect(replayBuffer).toBeEnabled());
    await user.type(replayBuffer, "8");

    expect(within(region).getByText("Replay buffer: enter a whole number from 16 to 4096 KiB.")).toBeVisible();
    expect(replayBuffer).toBeInvalid();
    expect(saveButton()).toBeDisabled();
    expect(presetSaved()?.terminal).toBeUndefined();
  });

  it.each([
    { page: "Sessions", label: "Sessions open at once", stored: { maxSessions: 120 }, added: "-", problem: "Sessions open at once: enter a whole number from 1 to 200." },
    { page: "Sessions", label: "Engine replay buffer (KiB)", stored: { scrollbackBytes: 1_048_576 }, added: "e", problem: "Replay buffer: enter a whole number from 16 to 4096 KiB." },
    { page: "Terminal", label: "Font size", stored: { fontSize: 18 }, added: "e", problem: "Font size: enter a whole number from 8 to 32 px." },
  ] as const)("$label に数として読めない字が混ざると、誤りを出して保存を止め、保存済みの値を残す", async ({ page, label, stored, added, problem }) => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default", terminal: stored }] });
    render(<SettingsPanel api={buildApi()} page={page} />);
    const region = await screen.findByRole("region", { name: page });
    const field = within(region).getByLabelText(label);

    await user.type(field, added);

    expect(field).toBeInvalid();
    expect(within(region).getByText(problem)).toBeVisible();
    expect(saveButton()).toBeDisabled();
    expect(presetSaved()?.terminal).toEqual(stored);
  });

  it("範囲の中でも整数でない数は、整数で指定するよう伝える", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);
    const region = await screen.findByRole("region", { name: "Terminal" });
    const fontSize = within(region).getByRole("textbox", { name: "Font size" });
    await user.clear(fontSize);
    await user.type(fontSize, "14.5");

    expect(within(region).getByText("Font size: enter a whole number from 8 to 32 px.")).toBeVisible();
  });

  it("says in the bar which number is wrong while its tab is not the one open", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);
    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    await user.type(within(region).getByLabelText("Terminals kept hidden"), "100");
    expect(within(region).getByText("Terminals kept hidden: enter a whole number from 1 to 99.")).toBeVisible();
    expect(saveBar()).toHaveTextContent("Correct the fields to save");

    openTerminalTab(region, "Display");
    expect(saveBar()).toHaveTextContent("Terminals kept hidden: enter a whole number from 1 to 99.");
  });

  it("says which way the directory was refused, and keeps what was typed", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Sessions" />);
    refuseWrites("start_directory_missing");

    const region = await screen.findByRole("region", { name: "Sessions" });
    const directory = within(region).getByLabelText(/^Starting directory/);
    await waitFor(() => expect(directory).toBeEnabled());
    await user.type(directory, "~/nowhere");
    await user.click(saveButton());

    expect(await screen.findByText("The specified directory does not exist.")).toBeVisible();
    expect(directory).toHaveValue("~/nowhere");
  });

  it("keeps what was typed on one tab while another is open, and saves both", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const region = await screen.findByRole("region", { name: "Terminal" });
    openTerminalTab(region, "Behaviour");
    const retained = within(region).getByLabelText("Terminals kept hidden");
    await waitFor(() => expect(retained).toBeEnabled());
    await user.type(retained, "7");
    await user.click(within(region).getByRole("tab", { name: "Display" }));
    await user.type(within(region).getByLabelText("Font size"), "14");
    await user.click(within(region).getByRole("tab", { name: "Behaviour" }));

    expect(within(region).getByRole("tab", { name: "Behaviour" })).toHaveAttribute("aria-selected", "true");
    expect(within(region).getByLabelText("Terminals kept hidden")).toHaveValue("7");
    await saveSettings(user);
    expect(presetSaved()?.terminal).toEqual({ retainedTerminals: 7, fontSize: 14 });
  });

  it("keeps the fields open while the changes are being saved, and says when they were", async () => {
    const user = userEvent.setup();
    render(<ToastProvider><SettingsPanel api={buildApi()} page="Sessions" /></ToastProvider>);
    const release = holdWrites();

    const region = await screen.findByRole("region", { name: "Sessions" });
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
    const speed = screen.getByRole("textbox", { name: "Speed limit" });
    await user.clear(speed);
    await user.type(speed, "64");

    release();

    await waitFor(() => expect(presetSaved()?.fileTransfers).toEqual({ maxConcurrent: 5 }));
    expect(speed).toHaveValue("64");
    expect(saveBar()).toHaveTextContent("Unsaved changes");
  });

  it("saves not reconnecting as a global choice, not as an empty field", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    const region = screen.getByRole("region", { name: "Sessions" });
    await user.selectOptions(within(region).getByLabelText(/^Reconnect after a dropped connection/), "0");
    await saveSettings(user);

    expect(server.document().global).toEqual({ terminal: { reconnect: 0 } });
  });

  it("loads a stored choice of never reconnecting", () => {
    withSettings({ global: { terminal: { reconnect: 0 } } });
    render(<SettingsPanel api={buildApi()} page="Sessions" />);

    expect(within(screen.getByRole("region", { name: "Sessions" })).getByLabelText(/^Reconnect after a dropped connection/)).toHaveValue("0");
  });

  it("turns OSC 52 on for every machine from the Sessions page, and says it reaches every machine", async () => {
    const user = userEvent.setup();
    withSettings({ global: { language: "en" } });
    render(<SettingsPanel api={buildApi()} page="Sessions" />);
    const shared = screen.getByRole("region", { name: "Reconnecting, connection log and OSC 52" });

    expect(within(shared).getByText("All machines")).toBeVisible();
    await user.click(within(shared).getByRole("checkbox", { name: "Allow writing to the clipboard" }));
    await saveSettings(user);
    expect(server.document().global).toEqual({ language: "en", terminal: { osc52: true } });
  });

  it("saves a preset's transfer setting and one every machine shares from the SFTP page at once", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="SFTP" />);
    const region = screen.getByRole("region", { name: "SFTP" });

    await user.selectOptions(await within(region).findByLabelText("Concurrent transfers"), "5");
    await user.selectOptions(within(region).getByLabelText("Finished transfers"), "300");
    await saveSettings(user);

    expect(presetSaved()?.fileTransfers).toEqual({ maxConcurrent: 5 });
    expect(server.document().global).toEqual({ fileTransfers: { clearCompletedAfterSeconds: 300 } });
  });

  it("leaves the language to the browser when asked", async () => {
    const user = userEvent.setup();
    withSettings({ global: { language: "en" } });
    render(<SettingsPanel api={buildApi()} page="General" />);
    await user.selectOptions(screen.getByLabelText("Display language"), "");
    await saveSettings(user);
    expect(server.document().global).toEqual({});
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
    render(<SettingsPanel api={buildApi()} page="Sessions" />);
    const region = screen.getByRole("region", { name: "Sessions" });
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

  it.each([
    { taken: "ほかのプリセットの名前（大文字と小文字だけが違う）", entered: "Phone" },
    { taken: "標準のプリセットの、画面に出ている名前", entered: "Standard" },
    { taken: "標準のプリセットの、ほかの言語の画面の名前", entered: "標準" },
  ])("$takenでは、プリセットを作成せず、理由を欄の下に出す", async ({ entered }) => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default" }, { id: "phone", name: "phone" }] });
    render(<SettingsPanel api={buildApi()} page="Terminal" />);
    await user.click(screen.getByRole("button", { name: "Actions for Standard" }));
    await user.click(screen.getByRole("menuitem", { name: "New preset" }));
    const name = screen.getByLabelText("Preset name");

    fireEvent.change(name, { target: { value: entered } });
    await user.click(screen.getByRole("button", { name: "New preset" }));

    expect(name).toHaveAccessibleDescription(/A preset with this name already exists/);
    expect(server.requests).toEqual([]);
  });

  it("前から標準と重複しているプリセットの名前は、変えると新しい名前を検査し、変えずに確定すると閉じる", async () => {
    const user = userEvent.setup();
    withSettings({ presets: [{ id: "default" }, { id: "mine", name: "Standard" }, { id: "phone", name: "Phone" }], presetInUse: "mine" });
    render(<SettingsPanel api={buildApi()} page="Terminal" />);
    await user.click(screen.getByRole("button", { name: "Actions for Standard" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const name = screen.getByLabelText("Preset name");

    fireEvent.change(name, { target: { value: "phone" } });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(name).toHaveAccessibleDescription(/A preset with this name already exists/);

    fireEvent.change(name, { target: { value: "Standard" } });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests).toEqual([]);
  });

  it.each([
    { reason: "空の", typed: "", message: /Enter a name\./ },
    { reason: "双方向制御文字のある", typed: "ops\u202edunlin", message: /bidirectional control characters/ },
  ])("$reasonマシンの名前には変更せず、理由を欄の下に出す", async ({ typed, message }) => {
    const user = userEvent.setup();
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    await user.click(screen.getByRole("button", { name: "Actions for desk" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const name = screen.getByLabelText("Machine name");

    fireEvent.change(name, { target: { value: typed } });
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(name).toHaveAccessibleDescription(message);
    expect(server.requests).toEqual([]);
  });

  it.each([
    { kind: "プリセット", page: "Terminal", savedName: "ops\u202edunlin", label: "Preset name" },
    { kind: "マシン", page: "Machines", savedName: "ops\u202epelican", label: "Machine name" },
  ] as const)("双方向制御文字のある保存済みの$kindの名前は、変えると新しい名前を検査し、変えずに確定すると何も保存せずに閉じる", async ({ page, savedName, label }) => {
    const user = userEvent.setup();
    withSettings({
      presets: [{ id: "default" }, { id: "phone", name: "ops\u202edunlin" }],
      presetInUse: "phone",
      machines: [{ id: testMachineId, settings: { name: "ops\u202epelican", presetId: "phone" }, facts: { os: "linux" } }],
    });
    render(<SettingsPanel api={buildApi()} page={page} />);
    await user.click(screen.getByRole("button", { name: `Actions for ${savedName}` }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const name = screen.getByLabelText(label);
    expect(name).toHaveValue(savedName);

    fireEvent.change(name, { target: { value: `${savedName} 2` } });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);

    fireEvent.change(name, { target: { value: savedName } });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests).toEqual([]);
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

    expect(within(region).getByText("In use")).toBeVisible();
    expect(within(region).getByText("Linux · sshc 0.59.0")).toBeVisible();
    const [, laptopPreset] = within(region).getAllByRole("combobox", { name: "Preset" });
    await user.selectOptions(laptopPreset!, "phone");
    const [, laptopPort] = within(region).getAllByRole("textbox", { name: "Port" });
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

  it("数として読めない字がポートに混ざると、誤りを出して保存を止め、保存済みのポートを残す", async () => {
    const user = userEvent.setup();
    const savedSettings = { name: "desk", port: 50001 };
    withSettings({ machines: [{ id: testMachineId, settings: savedSettings, facts: { os: "linux" } }] });
    render(<SettingsPanel api={buildApi()} page="Machines" />);
    const port = screen.getByRole("textbox", { name: "Port" });

    await user.type(port, "e");

    expect(port).toHaveValue("50001e");
    expect(port).toBeInvalid();
    expect(port).toHaveAccessibleDescription("Port: enter a whole number from 1024 to 65535.");
    expect(saveButton()).toBeDisabled();
    expect(server.document().machines[0]?.settings).toEqual(savedSettings);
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
    expect(within(region).queryByRole("textbox", { name: "Port" })).toBeNull();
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

    expect(within(region).getAllByRole("textbox", { name: "Port" })).toHaveLength(1);
    expect(within(region).getByText(/54447/u)).toBeVisible();
  });

  // 一覧の印は、開いているページの設定を持つ sshcエンジンのマシンに付く。
  it("marks the machine in use on the client's Machines, and the remote session's by its connection name on its own", async () => {
    await showRemoteSession({
      thisMachine: { machines: [{ id: testMachineId, settings: { name: "desk" }, facts: { os: "linux" } }] },
      remote: { machines: [{ id: "22222222222222222222222222222222", settings: { name: "rack" }, facts: { os: "linux" } }] },
    });

    const { unmount } = render(<SettingsPanel api={buildApi()} page="Machines" ofThisMachine />);
    expect(within(screen.getByRole("region", { name: "Machines" })).getByText("In use")).toBeVisible();
    unmount();

    render(<SettingsPanel api={buildApi()} page="Machines" />);
    expect(within(screen.getByRole("region", { name: "Machines" })).getByText("pelican")).toBeVisible();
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
    await waitFor(() => expect(within(region).getByRole("radio", { name: "Nord" })).toBeEnabled());
    await user.click(within(region).getByRole("radio", { name: "Nord" }));
    await user.type(within(region).getByLabelText("Font size"), "16");

    const preview = container.querySelector("[data-terminal-preview]");
    expect(preview).toHaveAttribute("data-term-palette", "nord");
    expect(preview).toHaveStyle({ fontSize: "16px" });
  });

  it("shows every group of Terminal and of Sessions as its own card on a phone, without tabs", async () => {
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
    const { rerender } = render(<SettingsPanel api={buildApi()} page="Terminal" />);

    const terminal = await screen.findByRole("region", { name: "Terminal" });
    expect(within(terminal).queryByRole("tablist")).not.toBeInTheDocument();
    for (const heading of ["Display", "Behaviour"]) {
      expect(within(terminal).getByRole("region", { name: heading })).toBeVisible();
    }
    expect(within(terminal).getByLabelText("Font size")).toBeInTheDocument();
    expect(within(terminal).getByRole("checkbox", { name: "Use WebGL rendering" })).toBeInTheDocument();

    rerender(<SettingsPanel api={buildApi()} page="Sessions" />);
    const sessions = await screen.findByRole("region", { name: "Sessions" });
    expect(within(sessions).queryByRole("tablist")).not.toBeInTheDocument();
    for (const heading of ["Startup", "Connection"]) {
      expect(within(sessions).getByRole("region", { name: heading })).toBeVisible();
    }
    expect(within(sessions).getByLabelText(/^Starting directory/)).toBeInTheDocument();
    expect(within(sessions).getByLabelText("Sessions open at once")).toBeInTheDocument();
  });

  it("closes every open connection at once", async () => {
    const user = userEvent.setup();
    const closeAll = vi.fn().mockResolvedValue([]);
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
    const closeAll = vi.fn().mockResolvedValue([]);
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
    const closeAll = vi.fn().mockResolvedValue([]);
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
    const closeAll = vi.fn(() => new Promise<[]>((resolve) => {
      finishClosing = () => resolve([]);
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
