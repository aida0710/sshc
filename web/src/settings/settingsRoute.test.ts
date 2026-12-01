import { describe, expect, it } from "vitest";
import {
  canonicalSettingsPath,
  parseSettingsLocation,
  settingsPagePath,
  settingsPages,
} from "./settingsRoute";

describe("settings routes", () => {
  it.each(settingsPages)("maps %s to a dedicated page", (page) => {
    const path = settingsPagePath(page);
    expect(parseSettingsLocation(path)?.page).toBe(page);
    expect(parseSettingsLocation(`${path}/`)?.page).toBe(page);
    expect(canonicalSettingsPath(`${path}/`)).toBe(path);
  });

  it.each(["/settings", "/settings/"])("rejects the removed settings landing %s", (path) => {
    expect(parseSettingsLocation(path)).toBeNull();
    expect(canonicalSettingsPath(path)).toBeNull();
  });

  it("rejects an unknown settings page", () => {
    expect(parseSettingsLocation("/settings/unknown")).toBeNull();
    expect(canonicalSettingsPath("/settings/unknown")).toBeNull();
  });
});
