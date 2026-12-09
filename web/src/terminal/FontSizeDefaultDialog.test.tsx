import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/context";
import { fakeSettingsServer } from "../testing/settingsServer";
import { FontSizeDefaultDialog } from "./FontSizeDefaultDialog";

const phonePreset = { id: "pelican-phone", name: "Phone", terminal: { fontSize: 14, copyOnSelect: false } };

function renderDialog({ size = 16, onSaved = () => {}, onCancel = () => {} }: { size?: number; onSaved?: () => void; onCancel?: () => void } = {}) {
  return render(<LanguageProvider initial="en"><FontSizeDefaultDialog size={size} onSaved={onSaved} onCancel={onCancel} /></LanguageProvider>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FontSizeDefaultDialog", () => {
  it("今の大きさと、画面が読むプリセットの名前を出して確かめる", () => {
    fakeSettingsServer({ presets: [{ id: "default" }, phonePreset], presetInUse: phonePreset.id });
    renderDialog();
    const dialog = screen.getByRole("dialog", { name: "Make 16px the default?" });
    expect(dialog).toHaveAccessibleDescription("Saves 16px as the font size of the Phone preset. Other open terminals change to it right away.");
    expect(screen.getByRole("button", { name: "Make default" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("名前を持たない標準のプリセットは「Standard」と出す", () => {
    fakeSettingsServer();
    renderDialog({ size: 20 });
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Saves 20px as the font size of the Standard preset. Other open terminals change to it right away.");
  });

  it("確かめると、プリセットのほかの設定を残したままフォントサイズを保存し、保存できてから知らせる", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default" }, phonePreset], presetInUse: phonePreset.id });
    const saved = vi.fn();
    renderDialog({ onSaved: saved });
    await userEvent.click(screen.getByRole("button", { name: "Make default" }));

    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(server.writesTo(`/api/v1/settings/presets/${phonePreset.id}`)).toEqual([{
      base: phonePreset,
      preset: { ...phonePreset, terminal: { fontSize: 16, copyOnSelect: false } },
    }]);
  });

  it("ほかの画面が先に設定を変えて保存できなかったら、ダイアログに失敗を出し、保存したとは知らせない", async () => {
    fakeSettingsServer();
    // 設定の店は、先に変えられたと断られたら読み直して1回だけやり直すので、2回とも断る。
    vi.spyOn(apiClient, "mutate").mockRejectedValue(new ApiError("settings_changed", 409, null));
    const saved = vi.fn();
    renderDialog({ onSaved: saved });
    await userEvent.click(screen.getByRole("button", { name: "Make default" }));

    expect(await screen.findByText("The settings could not be saved.")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "Make default" })).toBeEnabled();
    expect(saved).not.toHaveBeenCalled();
  });

  it("キャンセルしたら何も保存しない", async () => {
    const server = fakeSettingsServer();
    const cancel = vi.fn();
    renderDialog({ onCancel: cancel });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(cancel).toHaveBeenCalledOnce();
    expect(server.requests).toEqual([]);
  });
});
