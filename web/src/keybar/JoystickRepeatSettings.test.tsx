import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSettings, saveButton, saveSettings } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { JoystickRepeatSettings } from "./JoystickRepeatSettings";

afterEach(() => { vi.restoreAllMocks(); });

describe("JoystickRepeatSettings", () => {
  it("keeps the repeat delay and the two speeds in the preset being edited, once saved", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });
    renderSettings(<JoystickRepeatSettings presetId="phone" />);
    const interfaceOf = (id: string) => server.document().presets.find((preset) => preset.id === id)?.interface;

    fireEvent.change(screen.getByRole("slider", { name: "Repeat delay" }), { target: { value: "250" } });
    fireEvent.change(screen.getByRole("slider", { name: "Up and down speed" }), { target: { value: "5" } });
    fireEvent.change(screen.getByRole("slider", { name: "Left and right speed" }), { target: { value: "30" } });
    expect(screen.getByText("250 ms")).toBeInTheDocument();
    expect(interfaceOf("phone")).toBeUndefined();

    await saveSettings();
    expect(interfaceOf("phone")).toEqual({
      joystickRepeatDelayMilliseconds: 250,
      joystickVerticalRepeatsPerSecond: 5,
      joystickHorizontalRepeatsPerSecond: 30,
    });
    expect(interfaceOf("default")).toBeUndefined();
  });

  it("leaves nothing in the preset when a speed goes back to the default", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default", interface: { joystickVerticalRepeatsPerSecond: 12 } }] });
    renderSettings(<JoystickRepeatSettings presetId="default" />);
    const vertical = screen.getByRole("slider", { name: "Up and down speed" });
    expect(vertical).toHaveValue("12");
    expect(screen.getByText("12 per second")).toBeInTheDocument();

    fireEvent.change(vertical, { target: { value: "8" } });
    await userEvent.click(saveButton());
    await vi.waitFor(() => expect(server.document().presets[0]?.interface).toBeUndefined());
  });
});
