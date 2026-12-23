import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetSettingsForTests } from "../settings/settingsStore";
import { fakeSettingsServer, settingsDocument } from "../testing/settingsServer";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { AccentProvider, useAccent } from "./accentContext";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-accent");
  document.documentElement.removeAttribute("style");
});

function Probe() {
  const { accent } = useAccent();
  return <span>{`accent ${accent}`}</span>;
}

describe("AccentProvider", () => {
  it("shows the default lavender before the settings arrive", () => {
    render(<AccentProvider><Probe /></AccentProvider>);

    expect(screen.getByText("accent lavender")).toBeVisible();
    expect(document.documentElement).toHaveAttribute("data-accent", "lavender");
  });

  it("puts the accent of the preset this machine uses on the page", async () => {
    fakeSettingsServer({ presets: [{ id: "default", appearance: { accent: "sky" } }] });
    render(<AccentProvider><Probe /></AccentProvider>);

    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-accent", "sky"));
  });

  it("puts a saved colour of one's own on the page", async () => {
    fakeSettingsServer({ presets: [{ id: "default", appearance: { accent: "#3fa86b" } }] });
    render(<AccentProvider><Probe /></AccentProvider>);

    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-accent", "custom"));
    expect(document.documentElement.style.getPropertyValue("--ui-custom-accent")).toBe("#3fa86b");
    expect(document.documentElement.style.getPropertyValue("--ui-custom-accent-ink")).toBe("#111214");
  });

  it("follows the preset this machine uses, not the standard one", async () => {
    fakeSettingsServer({
      presets: [{ id: "default", appearance: { accent: "sky" } }, { id: "phone", name: "Phone", appearance: { accent: "pink" } }],
      presetInUse: "phone",
    });
    render(<AccentProvider><Probe /></AccentProvider>);

    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-accent", "pink"));
  });

  it("設定を読めなくなっても、最後に読んださし色のままにする", () => {
    render(<AccentProvider><Probe /></AccentProvider>);
    act(() => resetSettingsForTests(settingsDocument({ presets: [{ id: "default", appearance: { accent: "sky" } }] })));
    expect(document.documentElement).toHaveAttribute("data-accent", "sky");

    act(() => resetSettingsForTests());

    expect(document.documentElement).toHaveAttribute("data-accent", "sky");
  });

  it("設定が届く前は、前に読んだ自分の色で描く", () => {
    window.localStorage.setItem(localStorageKeys.accent, "#3fa86b"); // palette-exempt: 自分で決めた色の見本
    render(<AccentProvider><Probe /></AccentProvider>);

    expect(document.documentElement).toHaveAttribute("data-accent", "custom");
  });

  it("既定のさし色に戻すと、写しを残さない", () => {
    window.localStorage.setItem(localStorageKeys.accent, "sky");
    render(<AccentProvider><Probe /></AccentProvider>);

    act(() => resetSettingsForTests(settingsDocument()));

    expect(document.documentElement).toHaveAttribute("data-accent", "lavender");
    expect(window.localStorage.getItem(localStorageKeys.accent)).toBeNull();
  });
});
