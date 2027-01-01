import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../api/client";
import { settingsDocument } from "../testing/settingsServer";
import {
  currentSettings,
  currentThisMachineSettings,
  interfaceState,
  refreshSettings,
  resetSettingsForTests,
  setInterfaceState,
  setTransfersStopped,
  updateGlobalSettings,
  useSettings,
  useSettingsSync,
  useThisMachineSettings,
} from "./settingsStore";

const thisMachineId = "11111111111111111111111111111111";
const remoteMachineId = "22222222222222222222222222222222";

// twoEngines は、このマシンのエンジンと、リモートセッション r100 のエンジンの設定を答える。書いた先の道筋を残す。
function twoEngines() {
  const thisMachine = settingsDocument({ machineId: thisMachineId, state: { facts: { os: "linux" }, interface: { runTarget: "r100" } } });
  const remote = settingsDocument({ machineId: remoteMachineId });
  const written: string[] = [];
  vi.spyOn(apiClient, "read").mockImplementation(async (path: string) => {
    if (path === "/api/v1/settings") return structuredClone(thisMachine);
    if (path === "/api/v1/engines/r100/settings") return structuredClone(remote);
    throw new Error(`unexpected read ${path}`);
  });
  vi.spyOn(apiClient, "mutate").mockImplementation(async (path: string) => {
    written.push(path);
    return { transactionId: "test", written: [] };
  });
  resetSettingsForTests(null);
  return { written };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetSettingsForTests(null);
});

describe("settingsStore with a remote session chosen", () => {
  it("draws the screens with the remote engine's settings, and keeps the choice and the layout on this machine", async () => {
    const { written } = twoEngines();
    const { result } = renderHook(() => ({
      loaded: useSettingsSync(true, "r100"),
      shown: useSettings().document?.machineId,
      thisMachine: useThisMachineSettings().document?.machineId,
    }));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.shown).toBe(remoteMachineId);
    expect(result.current.thisMachine).toBe(thisMachineId);

    await act(async () => {
      await updateGlobalSettings((settings) => ({ ...settings, updateNoticeFoldedRelease: "v9.9.9" }));
      await setTransfersStopped(true);
      await setInterfaceState("sftpPanes", "[]");
    });
    expect(written).toEqual([
      "/api/v1/engines/r100/settings/global",
      "/api/v1/engines/r100/settings/state",
      "/api/v1/settings/state",
    ]);
  });

  it("waits for the remote engine's settings before saying they are read", async () => {
    let answer: (document: unknown) => void = () => {};
    twoEngines();
    vi.mocked(apiClient.read).mockImplementation(async (path: string) => {
      if (path === "/api/v1/settings") return settingsDocument({ machineId: thisMachineId });
      return new Promise((resolve) => { answer = resolve; });
    });
    const { result } = renderHook(() => useSettingsSync(true, "r100"));
    await waitFor(() => expect(vi.mocked(apiClient.read)).toHaveBeenCalledWith("/api/v1/engines/r100/settings", expect.anything()));
    expect(result.current).toBe(false);
    await act(async () => { answer(settingsDocument({ machineId: remoteMachineId })); });
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("設定を答えないエンジンを離れて選び直すと、前の答えを待たずに読み直す", async () => {
    twoEngines();
    const unanswered: AbortSignal[] = [];
    vi.mocked(apiClient.read).mockImplementation(async (path: string, options) => {
      if (path === "/api/v1/settings") return settingsDocument({ machineId: thisMachineId });
      return new Promise((_resolve, reject) => {
        const signal = options!.signal!;
        unanswered.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason as Error));
      });
    });
    const initialProps: { runTarget: string | null } = { runTarget: "r100" };
    const { rerender } = renderHook(({ runTarget }: { runTarget: string | null }) => useSettingsSync(true, runTarget), { initialProps });
    await waitFor(() => expect(unanswered).toHaveLength(1));

    rerender({ runTarget: null });
    expect(unanswered[0]!.aborted).toBe(true);
    rerender({ runTarget: "r100" });
    await waitFor(() => expect(unanswered).toHaveLength(2));
    expect(unanswered[1]!.aborted).toBe(false);
  });

  it("draws with this machine's settings again once localhost is chosen, and the remote one's at once when it is chosen again", async () => {
    twoEngines();
    const initialProps: { runTarget: string | null } = { runTarget: "r100" };
    const { result, rerender } = renderHook(({ runTarget }: { runTarget: string | null }) => {
      useSettingsSync(true, runTarget);
      return useSettings().document?.machineId;
    }, { initialProps });
    await waitFor(() => expect(result.current).toBe(remoteMachineId));

    rerender({ runTarget: null });
    expect(result.current).toBe(thisMachineId);
    expect(currentSettings()?.machineId).toBe(thisMachineId);

    rerender({ runTarget: "r100" });
    expect(result.current).toBe(remoteMachineId);
  });

  it("does not take back a choice with a read that answers while the choice is still being written", async () => {
    twoEngines();
    let finishWrite: () => void = () => {};
    vi.mocked(apiClient.mutate).mockImplementation(() => new Promise((resolve) => { finishWrite = () => resolve({ transactionId: "test", written: [] }); }));
    await act(async () => { await refreshSettings(); });
    vi.mocked(apiClient.read).mockImplementation(async () => settingsDocument({ machineId: thisMachineId }));

    let written: Promise<void> = Promise.resolve();
    act(() => { written = setInterfaceState("runTarget", "r200"); });
    await act(async () => { await refreshSettings(); });
    expect(interfaceState(currentThisMachineSettings(), "runTarget")).toBe("r200");

    await act(async () => { finishWrite(); await written; });
    expect(interfaceState(currentThisMachineSettings(), "runTarget")).toBe("r200");
  });
});

describe("設定を書けず、読み直しもできないとき", () => {
  const unreachable = new ApiError("remote_engine_unreachable", 502, null);
  const settingsChanged = new ApiError("settings_changed", 409, null);

  // engineRefusing は、言語が英語の設定を読んだあと、次の変更を refusal で断り、読み取りにも答えなくなったエンジン。
  function engineRefusing(refusal: ApiError) {
    resetSettingsForTests(settingsDocument({ global: { language: "en" } }));
    vi.spyOn(apiClient, "mutate").mockRejectedValueOnce(refusal).mockResolvedValue({ transactionId: "test", written: [] });
    vi.spyOn(apiClient, "read").mockRejectedValue(unreachable);
  }
  const chooseJapanese = () => updateGlobalSettings((settings) => ({ ...settings, language: "ja" }));

  it.each([unreachable, settingsChanged])("$code で断られた変更を残さず、失敗を返す", async (refusal) => {
    engineRefusing(refusal);

    await expect(chooseJapanese()).rejects.toBe(refusal);

    expect(currentSettings()?.global.language).toBe("en");
  });

  it("同じ変更をやり直すと、もう一度送る", async () => {
    engineRefusing(unreachable);
    await expect(chooseJapanese()).rejects.toThrow();

    await chooseJapanese();

    expect(currentSettings()?.global.language).toBe("ja");
    expect(vi.mocked(apiClient.mutate)).toHaveBeenCalledTimes(2);
  });

  it("読み直しを待つあいだに定期の読み直しが新しい設定を読めていれば、その設定を使う", async () => {
    engineRefusing(unreachable);
    const changedElsewhere = { language: "en", updateNoticeFoldedRelease: "v9.9.9" } as const;
    let failRead: () => void = () => {};
    vi.mocked(apiClient.read)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { failRead = () => reject(unreachable); }))
      .mockResolvedValue(settingsDocument({ global: changedElsewhere }));

    const refused = expect(chooseJapanese()).rejects.toThrow();
    await waitFor(() => expect(vi.mocked(apiClient.read)).toHaveBeenCalledOnce());
    await refreshSettings();
    failRead();
    await refused;

    expect(currentSettings()?.global).toEqual(changedElsewhere);
  });

  it("読み直しを待つあいだに変えた画面の並びは残す", async () => {
    engineRefusing(unreachable);
    let failRead: () => void = () => {};
    vi.mocked(apiClient.read).mockImplementation(() => new Promise((_resolve, reject) => { failRead = () => reject(unreachable); }));

    const refused = expect(chooseJapanese()).rejects.toThrow();
    await waitFor(() => expect(vi.mocked(apiClient.read)).toHaveBeenCalled());
    const kept = setInterfaceState("sftpPanes", "[]");
    failRead();
    await refused;
    await kept;

    expect(currentSettings()?.global.language).toBe("en");
    expect(interfaceState(currentThisMachineSettings(), "sftpPanes")).toBe("[]");
  });
});
