import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSettingsServer } from "../testing/settingsServer";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { SettingsPanel, type SettingsPanelApi } from "./SettingsPanel";
import type { SettingsItemRequest } from "./useSettingsItemRequest";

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

function terminalPage(itemRequest: SettingsItemRequest | null, blocker?: ReturnType<typeof captureNavigationBlocker>) {
  return (
    <ToastProvider>
      <SettingsPanel api={buildApi()} page="Terminal" itemRequest={itemRequest} onNavigationBlockerChange={blocker?.onNavigationBlockerChange} />
    </ToastProvider>
  );
}

function rowOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-setting="${id}"]`);
}

// finishGlow は、光の動きを終える。jsdom は CSS の動きを進めず、AnimationEvent も持たない。React はそのとき
// webkitAnimationEnd を聞くので、その名前で送る。
function finishGlow(row: HTMLElement) {
  fireEvent(row, Object.assign(new Event("webkitAnimationEnd", { bubbles: true }), { animationName: "sshc-setting-spotlight" }));
}

describe("検索の結果や URL で開いた設定の項目", () => {
  it("ほかのタブにある項目は、そのタブを開いてから行を光らせる", async () => {
    render(terminalPage({ id: "hidden-terminals", serial: 1 }));

    const region = screen.getByRole("region", { name: "Terminal" });
    expect(within(region).getByRole("tab", { name: "Behaviour" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(rowOf("hidden-terminals")).toHaveAttribute("data-spotlight"));
  });

  it("光は1回だけで、終わったら消える", async () => {
    render(terminalPage({ id: "font-size", serial: 1 }));
    await waitFor(() => expect(rowOf("font-size")).toHaveAttribute("data-spotlight"));

    finishGlow(rowOf("font-size")!);

    expect(rowOf("font-size")).not.toHaveAttribute("data-spotlight");
  });

  it("タブを切り替えて戻っても、同じ求めでは光らせ直さない", async () => {
    render(terminalPage({ id: "font-size", serial: 1 }));
    await waitFor(() => expect(rowOf("font-size")).toHaveAttribute("data-spotlight"));

    const region = screen.getByRole("region", { name: "Terminal" });
    fireEvent.click(within(region).getByRole("tab", { name: "Behaviour" }));
    fireEvent.click(within(region).getByRole("tab", { name: "Display" }));

    expect(rowOf("font-size")).not.toHaveAttribute("data-spotlight");
  });

  it("同じ項目をもう一度開くと、もう一度光る", async () => {
    const { rerender } = render(terminalPage({ id: "font-size", serial: 1 }));
    await waitFor(() => expect(rowOf("font-size")).toHaveAttribute("data-spotlight"));
    finishGlow(rowOf("font-size")!);

    rerender(terminalPage({ id: "font-size", serial: 2 }));

    await waitFor(() => expect(rowOf("font-size")).toHaveAttribute("data-spotlight"));
  });

  it("索引に無い id では、何も光らせない", () => {
    render(terminalPage({ id: "no-such-setting", serial: 1 }));

    expect(document.querySelector("[data-spotlight]")).toBeNull();
  });

  it("保存していない変更は、同じページの別の項目を開いても残り、ほかのページへ移るときだけ確かめる", async () => {
    const blocker = captureNavigationBlocker();
    render(terminalPage(null, blocker));
    await userEvent.type(within(screen.getByRole("region", { name: "Terminal" })).getByLabelText("Font size"), "15");

    expect(blocker.tryNavigate("/settings/terminal", "?setting=palette")).toBe(true);
    expect(blocker.tryNavigate("/settings/appearance")).toBe(false);
  });
});
