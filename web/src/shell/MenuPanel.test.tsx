import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UpdateApi, UpdateStatus } from "../api/update";
import { LanguageProvider } from "../i18n/context";
import { resetSettingsForTests, showRunTargetForTests } from "../settings/settingsStore";
import { settingsDocument } from "../testing/settingsServer";
import { menuBands, type MenuGroup } from "./menuEntries";
import { MenuPanel } from "./MenuPanel";

const { signOut } = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("../session/signOut", () => ({ signOut }));

const configuration: MenuGroup = {
  label: "shell.navConnections",
  items: [
    { key: "Config", label: "section.config", description: "menu.configDescription", icon: "config", href: "/config" },
    { key: "Keys", label: "section.keys", description: "menu.keysDescription", icon: "keys", href: "/keys" },
  ],
};
const settings: MenuGroup = {
  label: "section.settings",
  items: [
    { key: "General", label: "settings.generalHeading", description: "menu.generalDescription", icon: "global", href: "/settings/general" },
    { key: "Terminal", label: "terminal.settingsHeading", description: "menu.terminalDescription", icon: "terminal", href: "/settings/terminal" },
  ],
};
const others: MenuGroup = {
  label: "menu.others",
  items: [
    { key: "Sync", label: "section.sync", description: "menu.syncDescription", icon: "sync", href: "/sync" },
    { key: "About", label: "section.about", description: "menu.aboutDescription", icon: "info", href: "/about" },
  ],
};

function updateApi(status: UpdateStatus): UpdateApi {
  return { checkUpdate: vi.fn(), updateStatus: vi.fn().mockResolvedValue(status), previewUpdate: vi.fn(), startUpdate: vi.fn(), updateLog: vi.fn() };
}

function renderMenu({ onNavigate = vi.fn(), status = { current: "v1.0.0", available: false } }: { onNavigate?: () => void; status?: UpdateStatus } = {}) {
  render(
    <LanguageProvider initial="en">
      <MenuPanel bands={[{ tab: "thisMachine", columns: [[configuration], [settings]] }, { tab: "app", columns: [[others]] }]} onNavigate={onNavigate} api={updateApi(status)} />
    </LanguageProvider>,
  );
}

// renderMenuOfApp は、アプリと同じ帯（menuBands）で Menu を描く。このマシンの名前は desk である。
function renderMenuOfApp(runTarget: string | null) {
  resetSettingsForTests(settingsDocument());
  act(() => showRunTargetForTests(runTarget));
  const { container } = render(
    <LanguageProvider initial="en">
      <MenuPanel bands={menuBands(runTarget !== null)} onNavigate={vi.fn()} api={updateApi({ current: "v1.0.0", available: false })} />
    </LanguageProvider>,
  );
  return {
    bandNames: () => [...container.querySelectorAll<HTMLElement>("[data-menu-band]")].map((band) => within(band).getAllByRole("heading", { level: 2 })[0]?.textContent),
    band: (tab: string) => container.querySelector<HTMLElement>(`[data-menu-band="${tab}"]`)!,
  };
}

afterEach(() => resetSettingsForTests());

describe("MenuPanel", () => {
  it("shows two bands while no remote session is chosen: this machine by its name, and sshc itself", () => {
    const menu = renderMenuOfApp(null);

    expect(menu.bandNames()).toEqual(["desk", "sshc"]);
    const thisMachine = menu.band("thisMachine");
    expect(within(thisMachine).getByText("The machine sshc runs on")).toBeVisible();
    expect(within(within(thisMachine).getByRole("region", { name: "Presets" })).getByRole("link", { name: "Open Terminal" })).toHaveAttribute("href", "/settings/terminal");
    expect(within(within(thisMachine).getByRole("region", { name: "Settings" })).getByRole("link", { name: "Open Sessions" })).toHaveAttribute("href", "/settings/sessions");
  });

  it("shows three bands while a remote session is chosen, with the presets in the client's band", () => {
    const menu = renderMenuOfApp("pelican");

    expect(menu.bandNames()).toEqual(["pelican", "desk", "sshc"]);
    const remote = menu.band("remote");
    const client = menu.band("thisMachine");
    expect(within(remote).getByText("The remote session's engine")).toBeVisible();
    expect(within(client).getByText("Client")).toBeVisible();
    expect(within(remote).queryByRole("region", { name: "Presets" })).toBeNull();
    expect(within(within(client).getByRole("region", { name: "Presets" })).getByRole("link", { name: "Open Terminal" })).toHaveAttribute("href", "/settings/terminal");
    expect(within(within(remote).getByRole("region", { name: "Settings" })).getByRole("link", { name: "Open Sessions" })).toHaveAttribute("href", "/settings/sessions");
    expect(within(within(client).getByRole("region", { name: "Settings" })).getByRole("link", { name: "Open Sessions" })).toHaveAttribute("href", "/settings/this-machine/sessions");
  });

  it("leads with the search on a phone and opens it", async () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const onOpenSearch = vi.fn();
    render(
      <LanguageProvider initial="en">
        <MenuPanel bands={[{ tab: "thisMachine", columns: [[configuration], [settings]] }, { tab: "app", columns: [[others]] }]} onNavigate={vi.fn()} onOpenSearch={onOpenSearch} api={updateApi({ current: "v1.0.0", available: false })} />
      </LanguageProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Search pages, settings and connections" }));
    expect(onOpenSearch).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("lists each page with a line on what it is for", () => {
    renderMenu();

    expect(screen.getByRole("heading", { name: "Menu" })).toBeInTheDocument();
    const config = screen.getByRole("link", { name: "Open Config" });
    expect(config).toHaveAttribute("href", "/config");
    expect(config).toHaveTextContent("Edit config files and their Includes");
    expect(screen.getByRole("link", { name: "Open General" })).toHaveAttribute("href", "/settings/general");
    expect(screen.getByRole("link", { name: "Open Terminal" })).toHaveAttribute("href", "/settings/terminal");
  });

  it("keeps the language under Preferences", () => {
    renderMenu();

    const preferences = screen.getByRole("region", { name: "Preferences" });
    expect(within(preferences).getByLabelText("Language")).toBeInTheDocument();
  });

  it("says on About that a newer version is out, in place of its usual line", async () => {
    renderMenu({ status: { current: "v1.0.0", latest: "v1.1.0", available: true } });

    expect(await screen.findByText("v1.1.0 is available")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open About sshc" })).not.toHaveTextContent("Version and updates");
  });

  it("uses client navigation for an ordinary click", async () => {
    const onNavigate = vi.fn();
    renderMenu({ onNavigate });

    await userEvent.click(screen.getByRole("link", { name: "Open Sync" }));
    expect(onNavigate).toHaveBeenCalledWith("/sync");
  });

  it("offers no sign-out in the Android app, which cannot come back through the URL sshc open prints", () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    renderMenu();
    expect(screen.queryByRole("button", { name: "Sign out of this browser" })).toBeNull();
    vi.unstubAllGlobals();
  });

  it("signs out only after the confirmation and then reloads", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    signOut.mockResolvedValue(undefined);
    renderMenu();

    const signOutButton = screen.getByRole("button", { name: "Sign out of this browser" });
    expect(signOutButton).toHaveAccessibleDescription("Open it again from the URL sshc open prints");
    await user.click(signOutButton);
    expect(signOut).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Sign out of this browser?" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(dialog).not.toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Sign out of this browser" }));
    await user.click(screen.getByRole("dialog").querySelector("button:last-of-type") as HTMLElement);
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it("shows why signing out failed and stays on the page", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    signOut.mockRejectedValue(new Error("offline"));
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Sign out of this browser" }));
    await user.click(screen.getByRole("dialog").querySelector("button:last-of-type") as HTMLElement);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not sign out.");
    expect(reload).not.toHaveBeenCalled();

    await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Hide this notice" }));
    expect(screen.queryByRole("alert")).toBeNull();
    vi.unstubAllGlobals();
  });
});
