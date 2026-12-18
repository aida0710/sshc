import { vi } from "vitest";
import { resetSettingsForTests } from "../settings/settingsStore";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { settingsDocument } from "./settingsServer";

// PC 向けの表示（settings/desktopOptimization.ts）の条件を変えるテストの準備。どちらも、テストの後で
// resetDesktopOptimizationForTests で戻す。

// turnDesktopOptimizationOff は、PC 向けの表示を切ったプリセットにする。
export function turnDesktopOptimizationOff() {
  resetSettingsForTests(settingsDocument({ presets: [{ id: "default", interface: { desktopOptimization: "off" } }] }));
}

// showPhoneLayout は、画面をスマホの組み方にする。jsdom には matchMedia が無く、無いときは PC の組み方になる。
export function showPhoneLayout() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === mobileViewportQuery,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

export function resetDesktopOptimizationForTests() {
  resetSettingsForTests();
  vi.unstubAllGlobals();
}
