import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discardSettings, renderSettings } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { TerminalFontField } from "./TerminalFontField";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

function FontField() {
  return <TerminalFontField {...useTerminalSettingsDraft("default").groupProps} />;
}

const byName = () => screen.getByRole("radio", { name: /Named font|By name/ });

beforeEach(() => {
  fakeSettingsServer({ presets: [{ id: "default", terminal: { appearance: { font: "jetbrains-mono" } } }] });
});
afterEach(() => vi.restoreAllMocks());

describe("フォントの［名前で指定］", () => {
  it("変更を破棄すると、選んでいたフォントに戻る", async () => {
    renderSettings(<FontField />);
    await userEvent.click(byName());
    expect(byName()).toBeChecked();

    await discardSettings();

    expect(byName()).not.toBeChecked();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("既定に戻すと、選ばれたまま残らない", async () => {
    renderSettings(<FontField />);
    await userEvent.click(byName());
    await userEvent.type(screen.getByRole("textbox"), "Consolas");

    await userEvent.click(screen.getByRole("button", { name: /default/ }));

    expect(byName()).not.toBeChecked();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
