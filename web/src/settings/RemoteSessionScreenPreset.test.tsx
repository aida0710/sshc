import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import * as remoteEngines from "../api/remoteEngines";
import { settingsDocument } from "../testing/settingsServer";
import { resetChosenScreenPresetsForTests } from "./remoteSessionScreenPresets";
import { RemoteSessionScreenPreset } from "./RemoteSessionScreenPreset";
import { resetSettingsForTests, showRunTargetForTests } from "./settingsStore";

const thisMachine = settingsDocument({ presets: [{ id: "default" }, { id: "phone", name: "Phone" }] });

afterEach(() => {
  resetChosenScreenPresetsForTests();
  resetSettingsForTests();
  vi.restoreAllMocks();
});

it("shows nothing in this machine's own settings", () => {
  resetSettingsForTests(thisMachine);
  const { container } = render(<RemoteSessionScreenPreset onFailure={() => undefined} />);
  expect(container).toBeEmptyDOMElement();
});

it("offers this machine's presets for the remote session shown and keeps the one chosen", async () => {
  resetSettingsForTests(thisMachine);
  act(() => showRunTargetForTests("pelican"));
  const choose = vi.spyOn(remoteEngines, "chooseRemoteEngineScreenPreset")
    .mockResolvedValue({ engines: [{ alias: "pelican", connected: true, screenPreset: "phone" }] });
  render(<RemoteSessionScreenPreset onFailure={() => undefined} />);
  const select = screen.getByLabelText("This machine's preset this screen reads on pelican");
  expect(select).toHaveValue("default");

  await userEvent.selectOptions(select, "Phone");

  expect(choose).toHaveBeenCalledWith("pelican", "phone");
  expect(select).toHaveValue("phone");
});

it("reports a choice the engine refused", async () => {
  resetSettingsForTests(thisMachine);
  act(() => showRunTargetForTests("pelican"));
  vi.spyOn(remoteEngines, "chooseRemoteEngineScreenPreset").mockRejectedValue(new Error("refused"));
  const onFailure = vi.fn();
  render(<RemoteSessionScreenPreset onFailure={onFailure} />);

  await userEvent.selectOptions(screen.getByLabelText("This machine's preset this screen reads on pelican"), "Phone");

  expect(onFailure).toHaveBeenCalledOnce();
});
