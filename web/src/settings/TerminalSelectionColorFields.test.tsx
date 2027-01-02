import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { samplePalette } from "../testing/samplePalette";
import { SettingsWithBar } from "../testing/settingsDraft";
import { CustomPaletteDraftContext } from "./customPaletteDraft";
import { TerminalSelectionColorFields } from "./TerminalSelectionColorFields";
import { draftOf } from "./terminalSettingsDraft";

// 選択範囲の背景色が暗く、文字の色が明るい配色。
const harbour = samplePalette("harbour", "Harbour");

const backgroundNotice = "This colour is hard to tell from the text, so selected text will be hard to read.";
const foregroundNotice = "This colour is hard to tell from the selection background, so selected text will be hard to read.";

function renderSelectionColors(chosen: { selectionBackground?: string; selectionForeground?: string }) {
  const draft = { ...draftOf({ appearance: { palette: harbour.id } }), ...chosen };
  render(
    <SettingsWithBar>
      <CustomPaletteDraftContext.Provider value={{ palettes: [harbour], change: () => undefined, unavailable: false }}>
        <TerminalSelectionColorFields draft={draft} edit={() => undefined} problems={{}} />
      </CustomPaletteDraftContext.Provider>
    </SettingsWithBar>,
  );
}

it("選択範囲の背景色と文字色を両方決めると、見分けられる組なら、配色の色と近くても注意を出さない", () => {
  renderSelectionColors({ selectionBackground: "#dbeafe", selectionForeground: "#1e3a8a" });

  expect(screen.queryByText(backgroundNotice)).toBeNull();
  expect(screen.queryByText(foregroundNotice)).toBeNull();
});

it("選択範囲の背景色と文字色を両方決めると、見分けにくい組なら、配色の色と離れていても注意を出す", () => {
  renderSelectionColors({ selectionBackground: "#dbeafe", selectionForeground: "#ffffff" });

  expect(screen.getByText(foregroundNotice)).toBeInTheDocument();
});

it("選択範囲の片方の色だけを決めると、もう片方は配色の色と比べる", () => {
  renderSelectionColors({ selectionForeground: harbour.colors.selection });

  expect(screen.getByText(foregroundNotice)).toBeInTheDocument();
});
