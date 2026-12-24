import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSettingsServer } from "../testing/settingsServer";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { SettingsPanel, type SettingsPanelApi } from "./SettingsPanel";

beforeEach(() => {
  fakeSettingsServer();
});

describe("Settings > Terminal の［表示］", () => {
  // 配色とフォントは、見本を並べる高い一覧なので、よく変えるフォントサイズがその下にあると、開いただけでは見えない。
  it("フォントサイズを先頭に置く", async () => {
    const api = { passwordVault: vi.fn().mockResolvedValue(vaultStatus()), localShellProfiles: vi.fn().mockResolvedValue({ profiles: [] }) };
    render(<ToastProvider><SettingsPanel api={api as unknown as SettingsPanelApi} page="Terminal" /></ToastProvider>);

    const panel = await screen.findByRole("tabpanel");
    const shown = [...panel.querySelectorAll<HTMLElement>("[data-setting]")].map((row) => row.dataset.setting);
    expect(shown[0]).toBe("font-size");
    expect(within(panel).getByRole("spinbutton", { name: "Font size" })).toBeInTheDocument();
  });
});
