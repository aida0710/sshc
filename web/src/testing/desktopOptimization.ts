import { vi } from "vitest";
import { resetSettingsForTests } from "../settings/settingsStore";
import { touchFirstQuery, type FixedTouchMode } from "../terminal/touchMode";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { settingsDocument } from "./settingsServer";

// PC 向けの表示（settings/desktopOptimization.ts）の条件を変えるテストの準備。どれも、テストの後で
// resetDesktopOptimizationForTests で戻す。

// turnDesktopOptimizationOff は、PC 向けの表示を切ったプリセットにする。
export function turnDesktopOptimizationOff() {
  resetSettingsForTests(settingsDocument({ presets: [{ id: "default", interface: { desktopOptimization: "off" } }] }));
}

// fixTouchModeTo は、タッチ操作を自動判定にせず、mode に固定したプリセットにする。
export function fixTouchModeTo(mode: FixedTouchMode) {
  resetSettingsForTests(settingsDocument({ presets: [{ id: "default", interface: { touchMode: mode } }] }));
}

// showPhoneLayout は、画面をスマホの組み方にする。
export function showPhoneLayout() {
  answerOnlyMediaQuery(mobileViewportQuery);
}

// showTouchScreen は、画面を PC の大きさのまま、自動判定がタッチと答える画面（タブレットなど）にする。
export function showTouchScreen() {
  answerOnlyMediaQuery(touchFirstQuery);
}

// answerOnlyMediaQuery は、matching だけに当てはまる画面にする。jsdom には matchMedia が無く、無いときは PC の
// 組み方で、マウスで操作する画面になる。
function answerOnlyMediaQuery(matching: string) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === matching,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

export function resetDesktopOptimizationForTests() {
  resetSettingsForTests();
  vi.unstubAllGlobals();
}
