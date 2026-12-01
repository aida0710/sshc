import { describe, expect, it } from "vitest";
import {
  canonicalSettingsPath,
  parseSettingsPage,
  settingsPagePath,
  settingsPages,
  settingsPagesFor,
} from "./settingsRoute";

describe("settings routes", () => {
  it("offers every page for this machine, and leaves out the pages of screen-only settings for a remote session", () => {
    expect(settingsPagesFor(null)).toEqual(settingsPages);
    const remote = settingsPagesFor("pelican");
    expect(remote).not.toContain("Appearance");
    expect(remote).not.toContain("Shortcuts");
    expect(remote).toContain("Terminal");
    expect(remote).toContain("General");
  });

  it.each(settingsPages)("maps %s to a dedicated page", (page) => {
    const path = settingsPagePath(page);
    expect(parseSettingsPage(path)).toBe(page);
    expect(parseSettingsPage(`${path}/`)).toBe(page);
    expect(canonicalSettingsPath(`${path}/`)).toBe(path);
  });

  it.each(["/settings", "/settings/"])("rejects the removed settings landing %s", (path) => {
    expect(parseSettingsPage(path)).toBeNull();
    expect(canonicalSettingsPath(path)).toBeNull();
  });

  it("rejects an unknown settings page", () => {
    expect(parseSettingsPage("/settings/unknown")).toBeNull();
    expect(canonicalSettingsPath("/settings/unknown")).toBeNull();
  });
});
