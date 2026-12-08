import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserLocation } from "../routing/useSectionRoute";
import { settingsItemOf } from "./settingsItems";
import { useSettingsItemRequest } from "./useSettingsItemRequest";

const fontSize = settingsItemOf("font-size")!;

function renderRequest(location: BrowserLocation) {
  const navigateLocation = vi.fn(() => true);
  const hook = renderHook((current: BrowserLocation) => useSettingsItemRequest({ location: current, navigateLocation }), { initialProps: location });
  return { ...hook, navigateLocation };
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("設定の項目を開く求め", () => {
  it("項目を指す URL で開くと求める", () => {
    const { result } = renderRequest({ pathname: "/settings/terminal", search: "?setting=font-size" });

    expect(result.current.request).toEqual({ id: "font-size", serial: expect.any(Number) });
  });

  it("項目を指さない URL では求めない", () => {
    const { result } = renderRequest({ pathname: "/settings/terminal", search: "" });

    expect(result.current.request).toBeNull();
  });

  it("設定でないページの同じ名前の問い合わせは、項目と読まない", () => {
    const { result } = renderRequest({ pathname: "/snippets", search: "?setting=font-size" });

    expect(result.current.request).toBeNull();
  });

  it("検索の結果から開くと、項目を指す URL へ移る", () => {
    const { result, navigateLocation } = renderRequest({ pathname: "/", search: "" });

    act(() => result.current.openSettingsItem(fontSize));

    expect(navigateLocation).toHaveBeenCalledWith("/settings/terminal?setting=font-size");
  });

  it("今いる URL の項目を検索からもう一度開くと、移らずにもう一度求める", () => {
    window.history.replaceState(null, "", "/settings/terminal?setting=font-size");
    const { result, navigateLocation } = renderRequest({ pathname: "/settings/terminal", search: "?setting=font-size" });
    const first = result.current.request;

    act(() => result.current.openSettingsItem(fontSize));

    expect(navigateLocation).not.toHaveBeenCalled();
    expect(result.current.request?.id).toBe("font-size");
    expect(result.current.request?.serial).toBeGreaterThan(first!.serial);
  });
});
