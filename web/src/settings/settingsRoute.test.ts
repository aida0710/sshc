import { describe, expect, it } from "vitest";
import {
  canonicalSettingsPath,
  parseSettingsLocation,
  settingsLibraryOf,
  settingsPagePath,
  settingsPages,
  settingsTabOf,
  settingsTabPagePath,
  settingsTabPages,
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

  it("reads /settings/this-machine/<page> as this machine's page of the engine's and the shared settings", () => {
    expect(parseSettingsLocation("/settings/this-machine/sessions")).toEqual({ page: "Sessions", ofThisMachine: true });
    expect(parseSettingsLocation("/settings/this-machine/general/")).toEqual({ page: "General", ofThisMachine: true });
    expect(canonicalSettingsPath("/settings/this-machine/sessions/")).toBe("/settings/this-machine/sessions");
    expect(parseSettingsLocation("/settings/sessions")).toEqual({ page: "Sessions", ofThisMachine: false });
  });

  it("has no /settings/this-machine/ path for a page of the presets or for the open connections", () => {
    expect(parseSettingsLocation("/settings/this-machine/terminal")).toBeNull();
    expect(parseSettingsLocation("/settings/this-machine/connections")).toBeNull();
    expect(parseSettingsLocation("/settings/this-machine/unknown")).toBeNull();
  });
});

describe("the settings of each owner", () => {
  it("gives this machine every page while no remote session is chosen", () => {
    const pages = settingsTabPages("thisMachine", false);
    expect(pages).toEqual([...settingsPages]);
    expect(settingsTabPagePath("Sessions", "thisMachine", false)).toBe("/settings/sessions");
    expect(settingsTabPagePath("Terminal", "thisMachine", false)).toBe("/settings/terminal");
  });

  it("keeps the pages of the presets on this machine and leaves the open connections to the remote session", () => {
    const thisMachine = settingsTabPages("thisMachine", true);
    const remote = settingsTabPages("remote", true);

    expect(thisMachine).toContain("Terminal");
    expect(remote).not.toContain("Terminal");
    expect(thisMachine).toContain("Sessions");
    expect(remote).toContain("Sessions");
    expect(thisMachine).toContain("General");
    expect(remote).toContain("General");
    expect(thisMachine).not.toContain("Connections");
    expect(remote).toContain("Connections");
  });

  it("opens this machine's engine pages under /settings/this-machine/ while a remote session is chosen, and the presets where they always are", () => {
    expect(settingsTabPagePath("Sessions", "thisMachine", true)).toBe("/settings/this-machine/sessions");
    expect(settingsTabPagePath("Machines", "thisMachine", true)).toBe("/settings/this-machine/machines");
    expect(settingsTabPagePath("Terminal", "thisMachine", true)).toBe("/settings/terminal");
    expect(settingsTabPagePath("Sessions", "remote", true)).toBe("/settings/sessions");
  });

  it("tells whose page a path opens and which engine's settings it edits", () => {
    const remoteSessions = { page: "Sessions", ofThisMachine: false } as const;
    const thisMachineSessions = { page: "Sessions", ofThisMachine: true } as const;
    const terminal = { page: "Terminal", ofThisMachine: false } as const;

    expect(settingsTabOf(remoteSessions, true)).toBe("remote");
    expect(settingsTabOf(remoteSessions, false)).toBe("thisMachine");
    expect(settingsTabOf(thisMachineSessions, true)).toBe("thisMachine");
    expect(settingsTabOf(terminal, true)).toBe("thisMachine");

    expect(settingsLibraryOf(remoteSessions)).toBe("shownEngine");
    expect(settingsLibraryOf(thisMachineSessions)).toBe("thisMachine");
    expect(settingsLibraryOf(terminal)).toBe("thisMachine");
  });
});
