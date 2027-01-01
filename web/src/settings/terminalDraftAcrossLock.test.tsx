import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdDraftsForLock, releaseHeldDrafts } from "../routing/draftsAcrossLock";
import { discardSettings, saveBar, saveSettings, SettingsWithBar } from "../testing/settingsDraft";
import { fakeSettingsServer } from "../testing/settingsServer";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

// ロックすると画面は閉じ、設定の下書きだけが残る。解除して同じ画面を開いたあとの編集は、残った下書きに足す。

afterEach(() => {
  releaseHeldDrafts();
  vi.restoreAllMocks();
});

function TerminalEditor() {
  const { draft, groupProps: { edit } } = useTerminalSettingsDraft("default");
  return (
    <>
      <button onClick={() => edit({ fontSize: "18", palette: "dracula" })}>enlarge and use Dracula</button>
      <button onClick={() => edit({ tint: undefined })}>reset the tint</button>
      <button onClick={() => edit({ copyOnSelect: false })}>stop copying</button>
      <output aria-label="look">{`size ${draft.fontSize || "default"}, palette ${draft.palette || "theme"}`}</output>
    </>
  );
}

const openEditor = () => render(<SettingsWithBar><TerminalEditor /></SettingsWithBar>);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

function lockAndUnlock() {
  expect(holdDraftsForLock()).toBe("nothing");
  cleanup();
  openEditor();
}

describe("ロックの前から残したターミナルの設定の下書き", () => {
  it("解除したあとに別の項目を変えても、前に変えた項目が残る", async () => {
    const server = fakeSettingsServer();
    openEditor();
    press("enlarge and use Dracula");
    lockAndUnlock();

    press("stop copying");
    expect(screen.getByRole("status", { name: "look" })).toHaveTextContent("size 18, palette dracula");
    await saveSettings();

    expect(server.document().presets[0]?.terminal).toEqual({ fontSize: 18, copyOnSelect: false, appearance: { palette: "dracula" } });
  });

  it("既定に戻した項目も、解除したあとに別の項目を変えたときに元の値へ戻らない", async () => {
    const server = fakeSettingsServer({ presets: [{ id: "default", terminal: { appearance: { background: "harbour.png", backgroundTint: 30 } } }] });
    openEditor();
    press("reset the tint");
    lockAndUnlock();

    press("stop copying");
    await saveSettings();

    expect(server.document().presets[0]?.terminal).toEqual({ copyOnSelect: false, appearance: { background: "harbour.png" } });
  });

  it("解除したあとに破棄すると、保存してある設定に戻る", async () => {
    fakeSettingsServer();
    openEditor();
    press("enlarge and use Dracula");
    lockAndUnlock();

    await discardSettings();

    expect(screen.getByRole("status", { name: "look" })).toHaveTextContent("size default, palette theme");
    await waitFor(() => expect(saveBar()).toBeNull());
  });
});
