import { describe, expect, it } from "vitest";
import { settingsDocument } from "../testing/settingsServer";
import { screenPresetOf } from "./screenPreset";

const thisMachine = settingsDocument({
  presets: [{ id: "default" }, { id: "phone", name: "Phone" }, { id: "desk", name: "Desk" }],
  presetInUse: "desk",
});

describe("screenPresetOf", () => {
  it("reads this machine's own preset while no remote session is shown, whatever was chosen for an engine", () => {
    expect(screenPresetOf({ thisMachine, runTarget: null, chosen: { pelican: "phone" } }).id).toBe("desk");
  });

  it("reads the preset of this machine chosen for the engine shown", () => {
    const chosen = { pelican: "phone", dunlin: "default" };
    expect(screenPresetOf({ thisMachine, runTarget: "pelican", chosen }).id).toBe("phone");
    expect(screenPresetOf({ thisMachine, runTarget: "dunlin", chosen }).id).toBe("default");
  });

  it("falls back to the preset this machine uses when nothing was chosen or the chosen preset is gone", () => {
    expect(screenPresetOf({ thisMachine, runTarget: "pelican", chosen: {} }).id).toBe("desk");
    expect(screenPresetOf({ thisMachine, runTarget: "pelican", chosen: { pelican: "deleted" } }).id).toBe("desk");
  });
});
