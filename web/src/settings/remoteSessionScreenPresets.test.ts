import { expect, it } from "vitest";
import { currentChosenScreenPresets, keepChosenScreenPresets } from "./remoteSessionScreenPresets";

it("リモートセッションの一覧のうち、プリセットを選んだ接続先だけを覚え、一覧から消えたら忘れる", () => {
  keepChosenScreenPresets({ engines: [{ id: "pelican", alias: "pelican", connected: true, screenPreset: "phone" }, { id: "dunlin", alias: "dunlin", connected: false }] });
  expect(currentChosenScreenPresets()).toEqual({ pelican: "phone" });

  keepChosenScreenPresets({ engines: [{ id: "dunlin", alias: "dunlin", connected: false }] });
  expect(currentChosenScreenPresets()).toEqual({});
});

it("選んだものが変わらない一覧では、覚えているものを作り直さない", () => {
  keepChosenScreenPresets({ engines: [{ id: "pelican", alias: "pelican", connected: true, screenPreset: "phone" }] });
  const kept = currentChosenScreenPresets();
  keepChosenScreenPresets({ engines: [{ id: "pelican", alias: "pelican", connected: false, screenPreset: "phone" }] });
  expect(currentChosenScreenPresets()).toBe(kept);
});
