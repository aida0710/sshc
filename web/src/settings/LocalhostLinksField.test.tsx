import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSettings, saveSettings } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { LocalhostLinksField } from "./LocalhostLinksField";
import { presetInterfaceOf } from "./presetInterface";
import { currentSettings } from "./settingsStore";

afterEach(() => vi.restoreAllMocks());

describe("localhost のリンクの開き方の設定", () => {
  it("既定は転送して開き、選んだ開き方を編集しているプリセットに保存する", async () => {
    fakeSettingsServer({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });
    renderSettings(<LocalhostLinksField presetId="phone" />);
    const choice = screen.getByRole("combobox", { name: "localhost links" });
    expect(choice).toHaveValue("on");

    await userEvent.selectOptions(choice, "ask");
    await saveSettings();
    expect(presetInterfaceOf(currentSettings(), "phone").localhostLinkForwarding).toBe("ask");
    expect(presetInterfaceOf(currentSettings(), "default").localhostLinkForwarding).toBeUndefined();

    // 既定に戻すと、プリセットには書かない。
    await userEvent.selectOptions(choice, "on");
    await saveSettings();
    expect(presetInterfaceOf(currentSettings(), "phone").localhostLinkForwarding).toBeUndefined();
  });
});
