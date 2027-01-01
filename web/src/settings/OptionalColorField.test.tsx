import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { samplePalette } from "../testing/samplePalette";
import { SettingsWithBar } from "../testing/settingsDraft";
import { CustomPaletteDraftContext } from "./customPaletteDraft";
import { OptionalColorField } from "./OptionalColorField";

// 用意した配色とテーマの色は index.css が決めるので、e2e（terminal.spec.ts）で確かめる。ここでは、色を要素に直接置く
// 自作の配色で確かめる。
const harbour = samplePalette("harbour", "Harbour");

function renderBackgroundField(palette: string) {
  const onChange = vi.fn();
  render(
    <SettingsWithBar>
      <CustomPaletteDraftContext.Provider value={{ palettes: [harbour], change: () => undefined, unavailable: false }}>
        <OptionalColorField
          label="Background colour"
          color={null}
          choiceLabels={{ standard: "Colour scheme", custom: "Custom" }}
          startFrom={{ variable: "--ui-term-bg", withoutStyles: "#000000" }}
          contrastAgainst="--ui-term-fg"
          palette={palette}
          labels={{ picker: "Picker", code: "Code", lowContrast: "Hard to read" }}
          onChange={onChange}
        />
      </CustomPaletteDraftContext.Provider>
    </SettingsWithBar>,
  );
  return onChange;
}

it("自分で決める色に替えると、選んでいる配色の色から始まる", async () => {
  const onChange = renderBackgroundField(harbour.id);

  await userEvent.click(screen.getByRole("button", { name: "Custom" }));

  expect(onChange).toHaveBeenCalledWith(harbour.colors.background);
});
