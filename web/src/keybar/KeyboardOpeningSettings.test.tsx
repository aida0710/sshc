import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSettings, saveSettings } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { KeyboardOpeningSettings } from "./KeyboardOpeningSettings";

afterEach(() => { vi.restoreAllMocks(); });

describe("KeyboardOpeningSettings", () => {
  it("starts with the keyboard opening as before, and keeps what is turned on in the preset being edited, once saved", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });
    renderSettings(<KeyboardOpeningSettings presetId="phone" />);
    const interfaceOf = (id: string) => server.document().presets.find((preset) => preset.id === id)?.interface;
    const reopen = screen.getByRole("checkbox", { name: "Reopen the keyboard when you come back to the app" });
    const manually = screen.getByRole("checkbox", { name: "Don't open the keyboard when you tap the terminal" });
    expect(reopen).not.toBeChecked();
    expect(manually).not.toBeChecked();

    await userEvent.click(reopen);
    await userEvent.click(manually);
    await saveSettings();
    expect(interfaceOf("phone")).toEqual({ reopenKeyboardOnReturn: true, openKeyboardManually: true });
    expect(interfaceOf("default")).toBeUndefined();
  });

  it("leaves nothing in the preset when a switch goes back off", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default", interface: { openKeyboardManually: true } }] });
    renderSettings(<KeyboardOpeningSettings presetId="default" />);
    const manually = screen.getByRole("checkbox", { name: "Don't open the keyboard when you tap the terminal" });
    expect(manually).toBeChecked();

    await userEvent.click(manually);
    await saveSettings();
    expect(server.document().presets[0]?.interface).toBeUndefined();
  });
});
