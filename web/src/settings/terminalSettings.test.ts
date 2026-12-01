import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { settingsDocument } from "../testing/settingsServer";
import { resetSettingsForTests, showRunTargetForTests } from "./settingsStore";
import { useTerminalSettings } from "./terminalSettings";

afterEach(() => resetSettingsForTests());

// 接続先の設定を読めなくても（古い sshc、まだ読んでいない）、ターミナルの表示と操作は、このマシンのプリセットのまま。
it("keeps this machine's terminal settings while the remote session's settings are not read", () => {
  resetSettingsForTests(settingsDocument({ presets: [{ id: "default", terminal: { fontSize: 15 } }] }));
  act(() => showRunTargetForTests("pelican"));

  const { result } = renderHook(() => useTerminalSettings());

  expect(result.current.fontSize).toBe(15);
});
