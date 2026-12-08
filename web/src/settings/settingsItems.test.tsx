import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSettingsServer } from "../testing/settingsServer";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { settingsItems } from "./settingsItems";
import { SettingsPanel, type SettingsPanelApi } from "./SettingsPanel";

beforeEach(() => {
  fakeSettingsServer();
});

function buildApi(): SettingsPanelApi {
  return {
    passwordVault: vi.fn().mockResolvedValue(vaultStatus()),
    localShellProfiles: vi.fn().mockResolvedValue({ profiles: [] }),
    changeMasterPassword: vi.fn(),
  } as unknown as SettingsPanelApi;
}

describe("設定の索引", () => {
  // 索引の項目を開いたのにページに行が無いと、検索の結果を選んでも何も起きない。行の印を消した・id を書き違えたときに落ちる。
  it.each(settingsItems.map((item) => [item.id, item] as const))("%s を開くと、そのページの行が光る", async (id, item) => {
    render(
      <ToastProvider>
        <SettingsPanel api={buildApi()} page={item.page} itemRequest={{ id, serial: 1 }} />
      </ToastProvider>,
    );

    await waitFor(() => expect(document.querySelector(`[data-setting="${id}"]`)).toHaveAttribute("data-spotlight"));
  });

  it("id はどれも1つずつで、URL にそのまま書ける", () => {
    const ids = settingsItems.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))).toEqual([]);
  });
});
