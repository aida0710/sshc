import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../api/client";
import { renderSettings, saveBar, saveButton, saveSettings } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { SFTPSettingsSection } from "./SFTPSettingsSection";

afterEach(() => vi.restoreAllMocks());

// fileTransfersOf is a preset's transfer settings as the engine keeps them.
function fileTransfersOf(server: ReturnType<typeof fakeSettingsServer>, id: string): unknown {
  return server.document().presets.find((preset) => preset.id === id)?.fileTransfers;
}

describe("Settings > SFTP", () => {
  it("shows the preset's transfer settings and the exclusions, with the defaults for what it left out", () => {
    fakeSettingsServer({ presets: [{ id: "default", fileTransfers: { largeFileParallelism: 4 } }] });
    renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);

    const transfers = screen.getByRole("region", { name: "Transfers" });
    const exclusions = screen.getByRole("region", { name: "Transfer exclusions" });
    expect(within(transfers).getByRole("spinbutton", { name: "Speed limit" })).toHaveValue(0);
    expect(within(transfers).getByRole("combobox", { name: "Concurrent transfers" })).toHaveValue("2");
    expect(screen.getByRole("spinbutton", { name: "Split at" })).toHaveValue(100);
    expect(screen.getByRole("spinbutton", { name: "Streams" })).toHaveValue(4);
    expect(screen.getByRole("spinbutton", { name: "Chunk" })).toHaveValue(32);
    expect(within(exclusions).getByRole("textbox", { name: "Exclusion patterns (one per line)" })).toBeVisible();
    // 一覧にサムネイルを出すかは画面の設定で、Appearance のページにある。
    expect(screen.queryByRole("checkbox", { name: "Show thumbnails of images" })).toBeNull();
  });

  it("saves the changes in the preset being edited, leaving the defaults out", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });
    renderSettings(<SFTPSettingsSection presetId="phone" showHeading={false} />);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Concurrent transfers" }), "5");
    const speed = screen.getByRole("spinbutton", { name: "Speed limit" });
    fireEvent.change(speed, { target: { value: "2048" } });
    expect(fileTransfersOf(server, "phone")).toBeUndefined();
    await saveSettings();
    expect(fileTransfersOf(server, "phone")).toEqual({ maxConcurrent: 5, speedLimitBytesPerSecond: 2048 * 1024 });

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Concurrent transfers" }), "2");
    await userEvent.click(saveButton());
    await vi.waitFor(() => expect(fileTransfersOf(server, "phone")).toEqual({ speedLimitBytesPerSecond: 2048 * 1024 }));
    expect(fileTransfersOf(server, "default")).toBeUndefined();
  });

  it("offers to save from the first character typed, and not while a number is out of range", async () => {
    fakeSettingsServer();
    renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);
    const streams = screen.getByRole("spinbutton", { name: "Streams" });
    expect(saveBar()).toBeNull();

    fireEvent.change(streams, { target: { value: "8" } });
    expect(saveButton()).toBeEnabled();

    fireEvent.change(streams, { target: { value: "800" } });
    expect(streams).toHaveValue(800);
    expect(streams).toHaveAccessibleDescription("Streams: enter a whole number from 1 to 128.");
    expect(saveButton()).toBeDisabled();
  });

  it("says when the changes could not be saved, and keeps them", async () => {
    fakeSettingsServer();
    renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);
    vi.mocked(apiClient.mutate).mockRejectedValue(new ApiError("disk_full", 500, null));

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Concurrent transfers" }), "5");
    await userEvent.click(saveButton());

    expect(await screen.findByText("The settings could not be saved.")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Concurrent transfers" })).toHaveValue("5");
  });

  describe("the reconnect limit", () => {
    const limitField = () => screen.getByRole("spinbutton", { name: "Reconnect limit" });
    const sharedTransfersOf = (server: ReturnType<typeof fakeSettingsServer>) => server.document().global.fileTransfers;

    it("takes no zero while transfers resume by themselves, since zero would never resume them", () => {
      fakeSettingsServer({ global: { fileTransfers: { autoReconnect: true, maxReconnectAttempts: 5 } } });
      renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);

      fireEvent.change(limitField(), { target: { value: "0" } });
      expect(limitField()).toHaveAccessibleDescription("Reconnect limit: enter a whole number from 1 to 10.");
      expect(saveButton()).toBeDisabled();
    });

    it("goes back to three when it is reset while transfers resume by themselves", async () => {
      const server = fakeSettingsServer({ global: { fileTransfers: { autoReconnect: true, maxReconnectAttempts: 5 } } });
      renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);

      await userEvent.click(screen.getByRole("button", { name: "Reset Reconnect limit to default" }));
      expect(limitField()).toHaveValue(3);
      expect(screen.queryByRole("button", { name: "Reset Reconnect limit to default" })).toBeNull();
      await saveSettings();
      expect(sharedTransfersOf(server)).toEqual({ autoReconnect: true, maxReconnectAttempts: 3 });
    });

    it("shows three when only resuming was saved, as the engine then uses", () => {
      fakeSettingsServer({ global: { fileTransfers: { autoReconnect: true } } });
      renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);

      expect(limitField()).toHaveValue(3);
      expect(saveBar()).toBeNull();
    });

    it("shows the limit in use again when resuming is turned off after a refused zero", async () => {
      fakeSettingsServer({ global: { fileTransfers: { autoReconnect: true, maxReconnectAttempts: 5 } } });
      renderSettings(<SFTPSettingsSection presetId="default" showHeading={false} />);

      fireEvent.change(limitField(), { target: { value: "0" } });
      await userEvent.click(screen.getByRole("checkbox", { name: "Resume automatically" }));
      expect(limitField()).toHaveValue(5);
      expect(saveButton()).toBeEnabled();
    });
  });
});
