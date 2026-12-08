import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSettingsServer } from "../testing/settingsServer";
import { saveBar, saveSettings } from "../testing/settingsDraft";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { SettingsPanel, type SettingsPanelApi } from "./SettingsPanel";
import type { SettingsPage } from "./settingsRoute";

let server: ReturnType<typeof fakeSettingsServer>;

beforeEach(() => {
  server = fakeSettingsServer();
});

function renderPage(page: SettingsPage) {
  const api = {
    passwordVault: vi.fn().mockResolvedValue(vaultStatus()),
    localShellProfiles: vi.fn().mockResolvedValue({ profiles: [] }),
    changeMasterPassword: vi.fn(),
  } as unknown as SettingsPanelApi;
  render(<ToastProvider><SettingsPanel api={api} page={page} /></ToastProvider>);
  return screen.getByRole("region", { name: page });
}

const resetFontSize = { name: "Reset Font size to default" };

describe("既定に戻すボタン", () => {
  it("既定から変えた欄の行にだけ出る", async () => {
    server = fakeSettingsServer({ presets: [{ id: "default", terminal: { fontSize: 16 } }] });
    const region = renderPage("Terminal");

    expect(await within(region).findByRole("button", resetFontSize)).toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: "Reset Colour scheme to default" })).toBeNull();
  });

  it("打って既定から変えると出てくる", async () => {
    const region = renderPage("Terminal");
    expect(within(region).queryByRole("button", resetFontSize)).toBeNull();

    await userEvent.type(within(region).getByLabelText("Font size"), "18");

    expect(within(region).getByRole("button", resetFontSize)).toBeInTheDocument();
  });

  it("戻した値は保存するまで適用せず、保存すると既定の値になる", async () => {
    server = fakeSettingsServer({ presets: [{ id: "default", terminal: { fontSize: 16 } }] });
    const region = renderPage("Terminal");

    await userEvent.click(await within(region).findByRole("button", resetFontSize));

    expect(within(region).getByLabelText("Font size")).toHaveValue(null);
    expect(saveBar()).not.toBeNull();
    expect(server.document().presets[0]?.terminal?.fontSize).toBe(16);

    await saveSettings();
    expect(server.document().presets[0]?.terminal?.fontSize).toBeUndefined();
  });

  it("戻したあとは、その行の欄にフォーカスがある", async () => {
    server = fakeSettingsServer({ presets: [{ id: "default", terminal: { fontSize: 16 } }] });
    const region = renderPage("Terminal");

    await userEvent.click(await within(region).findByRole("button", resetFontSize));

    expect(within(region).getByLabelText("Font size")).toHaveFocus();
  });

  it("打った文字を自分で持つ欄も、戻すと既定の値を出す", async () => {
    const region = renderPage("General");
    const capacity = await within(region).findByRole("spinbutton", { name: "Library capacity" });
    await userEvent.clear(capacity);
    await userEvent.type(capacity, "64");

    await userEvent.click(within(region).getByRole("button", { name: "Reset Library capacity to default" }));

    await waitFor(() => expect(within(region).getByRole("spinbutton", { name: "Library capacity" })).toHaveValue(16));
    expect(within(region).queryByRole("button", { name: "Reset Library capacity to default" })).toBeNull();
  });
});
