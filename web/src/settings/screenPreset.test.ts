import { describe, expect, it } from "vitest";
import { settingsDocument } from "../testing/settingsServer";
import { screenPresetOf } from "./screenPreset";

const remote = settingsDocument({
  presets: [{ id: "default" }, { id: "phone", name: "Phone" }, { id: "desk", name: "Desk" }],
  presetInUse: "desk",
});

describe("screenPresetOf", () => {
  it("reads this machine's own preset while no remote session is shown, whatever was chosen for an engine", () => {
    expect(screenPresetOf({ shown: remote, runTarget: null, chosen: { pelican: "phone" } }).id).toBe("desk");
  });

  it("reads the preset this machine chose for the engine shown", () => {
    const chosen = { pelican: "phone", dunlin: "default" };
    expect(screenPresetOf({ shown: remote, runTarget: "pelican", chosen }).id).toBe("phone");
    expect(screenPresetOf({ shown: remote, runTarget: "dunlin", chosen }).id).toBe("default");
  });

  it("falls back to the preset the engine uses when nothing was chosen or the chosen preset is gone", () => {
    expect(screenPresetOf({ shown: remote, runTarget: "pelican", chosen: {} }).id).toBe("desk");
    expect(screenPresetOf({ shown: remote, runTarget: "pelican", chosen: { pelican: "deleted" } }).id).toBe("desk");
  });
});
