import { describe, expect, it } from "vitest";
import { settingsDocument } from "../testing/settingsServer";
import { chosenRemoteSessionPresets, screenPresetOf } from "./screenPreset";

const remote = settingsDocument({
  presets: [{ id: "default" }, { id: "phone", name: "Phone" }, { id: "desk", name: "Desk" }],
  presetInUse: "desk",
});
const choosing = (kept: string) => settingsDocument({ state: { facts: { os: "linux" }, interface: { remoteSessionPresets: kept } } });

describe("screenPresetOf", () => {
  it("reads this machine's own preset while no remote session is shown, whatever was chosen for an engine", () => {
    const thisMachine = choosing(JSON.stringify({ pelican: "phone" }));
    expect(screenPresetOf({ shown: remote, runTarget: null, thisMachine }).id).toBe("desk");
  });

  it("reads the preset this machine chose for the engine shown", () => {
    const thisMachine = choosing(JSON.stringify({ pelican: "phone", dunlin: "default" }));
    expect(screenPresetOf({ shown: remote, runTarget: "pelican", thisMachine }).id).toBe("phone");
    expect(screenPresetOf({ shown: remote, runTarget: "dunlin", thisMachine }).id).toBe("default");
  });

  it("falls back to the preset the engine uses when nothing was chosen or the chosen preset is gone", () => {
    expect(screenPresetOf({ shown: remote, runTarget: "pelican", thisMachine: settingsDocument() }).id).toBe("desk");
    expect(screenPresetOf({ shown: remote, runTarget: "pelican", thisMachine: choosing(JSON.stringify({ pelican: "deleted" })) }).id).toBe("desk");
  });
});

describe("chosenRemoteSessionPresets", () => {
  it("treats a kept value that is not a map of names to ids as nothing chosen", () => {
    expect(chosenRemoteSessionPresets(choosing("not json"))).toEqual({});
    expect(chosenRemoteSessionPresets(choosing("[1]"))).toEqual({});
    expect(chosenRemoteSessionPresets(choosing(JSON.stringify({ pelican: 3, dunlin: "phone" })))).toEqual({ dunlin: "phone" });
  });
});
