import { describe, expect, it } from "vitest";
import { menuBands, type MenuBand } from "./menuEntries";

// hrefsOf は、帯の中の label のまとまりに並ぶページの名前と道筋。その帯にまとまりが無ければ null。
function hrefsOf(band: MenuBand | undefined, label: string): Record<string, string> | null {
  const group = band?.columns.flat().find((candidate) => candidate.label === label);
  return group === undefined ? null : Object.fromEntries(group.items.map((item) => [item.label, item.href]));
}

const presets = "settings.tabPreset";
const settings = "section.settings";

describe("menuBands", () => {
  it("has this machine's band and the app's while no remote session is chosen", () => {
    const bands = menuBands(false);
    const [thisMachine] = bands;

    expect(bands.map((band) => band.tab)).toEqual(["thisMachine", "app"]);
    expect(hrefsOf(thisMachine, presets)).toMatchObject({ "terminal.settingsHeading": "/settings/terminal" });
    expect(hrefsOf(thisMachine, settings)).toMatchObject({
      "settings.sessionsHeading": "/settings/sessions",
      "desktop.closeAllHeading": "/settings/connections",
    });
    expect(hrefsOf(thisMachine, "shell.navConnections")).toMatchObject({ "section.config": "/config" });
  });

  it("puts the remote session's band first while one is chosen, and keeps the presets in this machine's band", () => {
    const bands = menuBands(true);
    const [remote, thisMachine] = bands;

    expect(bands.map((band) => band.tab)).toEqual(["remote", "thisMachine", "app"]);
    expect(hrefsOf(remote, presets)).toBeNull();
    expect(hrefsOf(thisMachine, presets)).toMatchObject({ "terminal.settingsHeading": "/settings/terminal" });
    expect(hrefsOf(remote, settings)).toMatchObject({
      "settings.sessionsHeading": "/settings/sessions",
      "desktop.closeAllHeading": "/settings/connections",
    });
    expect(hrefsOf(thisMachine, settings)).toMatchObject({ "settings.sessionsHeading": "/settings/this-machine/sessions" });
    expect(hrefsOf(thisMachine, settings)).not.toHaveProperty(["desktop.closeAllHeading"]);
    // ~/.ssh に置くものは、画面が相手にしている sshc エンジンのものである。
    expect(hrefsOf(remote, "shell.navConnections")).toMatchObject({ "section.config": "/config" });
    expect(hrefsOf(thisMachine, "shell.navConnections")).toBeNull();
  });
});
