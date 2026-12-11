import { describe, expect, it } from "vitest";
import { applyTerminalRuntimeOptions, type TerminalRuntimeSettings } from "./runtimeOptions";
import { displayOptions, standardTerminalDisplay } from "./terminalDisplay";
import { lookOptions, standardTerminalLook } from "./terminalLook";
import { operationOptions, standardTerminalOperation } from "./terminalOperation";

const standard: TerminalRuntimeSettings = {
  ...lookOptions(standardTerminalLook, true),
  ...operationOptions(standardTerminalOperation),
  ...displayOptions(standardTerminalDisplay, false),
  fontSize: 13,
  scrollback: 5_000,
};

describe("開いているターミナルへの設定の反映", () => {
  it("フォントサイズが変わると、設定を当てて、行と列の合わせ直しを求める", () => {
    const options = { ...standard };

    const result = applyTerminalRuntimeOptions(options, { ...standard, cursorBlink: false, fontSize: 16, scrollback: 20_000 });

    expect(options).toMatchObject({ cursorBlink: false, fontSize: 16, scrollback: 20_000 });
    expect(result.refit).toBe(true);
  });

  it("フォントの太さが変わると、合わせ直しを求める", () => {
    const options = { ...standard };

    expect(applyTerminalRuntimeOptions(options, { ...standard, fontWeight: 300 }).refit).toBe(true);
    expect(options.fontWeight).toBe(300);
  });

  it("行の高さ・字のあいだ・スクロールバーの有無が変わると、合わせ直しを求める", () => {
    expect(applyTerminalRuntimeOptions({ ...standard }, { ...standard, lineHeight: 1.2 }).refit).toBe(true);
    expect(applyTerminalRuntimeOptions({ ...standard }, { ...standard, letterSpacing: 1 }).refit).toBe(true);
    expect(applyTerminalRuntimeOptions({ ...standard }, { ...standard, ...displayOptions({ ...standardTerminalDisplay, scrollbar: false }, false) }).refit).toBe(true);
  });

  it("同じ設定から作ったスクロールバーのオプションは、合わせ直しを求めない", () => {
    expect(applyTerminalRuntimeOptions({ ...standard }, { ...standard, ...displayOptions(standardTerminalDisplay, false) }).refit).toBe(false);
  });

  it("カーソルやスクロールバックだけが変わっても、合わせ直しを求めない", () => {
    const options = { ...standard };

    const result = applyTerminalRuntimeOptions(options, { ...standard, cursorStyle: "bar", cursorBlink: false, scrollback: 1_000, scrollSensitivity: 3 });

    expect(options).toMatchObject({ cursorStyle: "bar", cursorBlink: false, scrollback: 1_000, scrollSensitivity: 3 });
    expect(result.refit).toBe(false);
  });
});
