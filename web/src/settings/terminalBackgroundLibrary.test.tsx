import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { EngineApisProvider, useEngineApisOf } from "../shell/engineApis";
import { fakeSettingsServer } from "../testing/settingsServer";
import { SettingsDraftProvider } from "./SettingsDraftProvider";
import { TerminalSettingsSection } from "./TerminalSettingsSection";

// Settings の Terminal のページは、リモートセッションを選んでいても、このマシンのプリセットを編集する。プリセットが選ぶ
// 背景の画像は、このマシンの sshc エンジンが持つものから選ばないと、ターミナルに出ない。

const imageList = (name: string) => ({
  backgrounds: [{ name, bytes: 12, type: "image/png" }],
  usedBytes: 12,
  capacityBytes: 16 * 1024 * 1024,
  remainingBytes: 1024,
});

// readImages は、中身を読みに行った画像の API のパス。
let readImages: string[];

beforeEach(() => {
  readImages = [];
  fakeSettingsServer({ presets: [{ id: "default", terminal: { appearance: { background: "harbour.png" } } }] }, {
    read: async (path) => {
      if (path === "/api/v1/terminal/backgrounds") return imageList("harbour.png");
      if (path === "/api/v1/engines/pelican/terminal/backgrounds") return imageList("pelican.png");
      throw new Error(`unexpected read ${path}`);
    },
  });
  vi.spyOn(apiClient, "send").mockImplementation(async (path) => {
    readImages.push(path);
    return new Response(null, { status: 404 });
  });
});
afterEach(() => vi.restoreAllMocks());

function TerminalPageWithPelicanChosen() {
  return (
    <EngineApisProvider apis={useEngineApisOf("pelican")}>
      <SettingsDraftProvider library="thisMachine">
        <TerminalSettingsSection presetId="default" showHeading={false} />
      </SettingsDraftProvider>
    </EngineApisProvider>
  );
}

it("リモートセッションを選んでいても、ターミナルの背景の画像はこのマシンのライブラリから選ぶ", async () => {
  render(<TerminalPageWithPelicanChosen />);
  const field = within(screen.getByRole("group", { name: "Background image" }));
  expect(await field.findByText("harbour.png")).toBeVisible();

  await userEvent.click(field.getByRole("button", { name: "Change" }));

  const library = within(screen.getByRole("dialog", { name: "Background image library" }));
  expect(await library.findByRole("button", { name: "Actions for harbour.png" })).toBeVisible();
  expect(library.queryByText("pelican.png")).not.toBeInTheDocument();
  // 見本、欄、一覧のサムネイルも、このマシンの画像を描く。
  expect(new Set(readImages)).toEqual(new Set(["/api/v1/terminal/backgrounds/harbour.png"]));
});
