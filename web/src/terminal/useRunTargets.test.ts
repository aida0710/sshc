import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import type { RemoteEnginesApi } from "../api/remoteEngines";
import { refreshSettings, resetSettingsForTests } from "../settings/settingsStore";
import { currentTabRunTarget, forgetTabRunTargetForTests } from "../settings/tabRunTarget";
import { fakeSettingsServer } from "../testing/settingsServer";
import { useRunTargets } from "./useRunTargets";

function enginesAPI(aliases: string[]): RemoteEnginesApi {
  let listed = aliases;
  const list = () => ({ engines: listed.map((alias) => ({ alias, connected: true })) });
  return {
    list: vi.fn(async () => list()),
    add: vi.fn(async (alias: string) => { listed = [...listed, alias]; }),
    remove: vi.fn(async (alias: string) => { listed = listed.filter((each) => each !== alias); return list(); }),
  } as unknown as RemoteEnginesApi;
}

// tab は、このマシンのエンジンが stored を最後に選んだものとして残しているときに、開いているタブである。
function tab(stored = "") {
  const server = fakeSettingsServer(
    { state: { facts: { os: "linux" }, interface: stored === "" ? {} : { runTarget: stored } } },
    { read: async () => ({ sessions: [], maxSessions: 50 }) },
  );
  const api = enginesAPI(["r100", "mirage"]);
  // mayChange は、画面に保存していない下書きがあるときに false を返す（App の mayLeaveFor）。
  const mayChange = vi.fn(() => true);
  const open = () => renderHook(() => useRunTargets({ translate: (key) => key, enabled: true, localVersion: "v0", mayChange, api }));
  return { server, api, mayChange, open };
}

// chooseInAnotherTab は、ほかのタブがマシンを選び、このタブが次の読み直しでそれを知るところを真似る。
async function chooseInAnotherTab(server: ReturnType<typeof tab>["server"], alias: string) {
  server.document().state.interface = { runTarget: alias };
  await act(async () => { await refreshSettings(); });
}

it("ほかのタブが別のリモートセッションを選んでも、このタブは選んだものを出し続ける", async () => {
  const { server, open } = tab("r100");
  const { result } = open();
  await waitFor(() => expect(result.current.listed).toBe(true));
  expect(result.current.selected).toBe("r100");

  await chooseInAnotherTab(server, "mirage");

  expect(result.current.selected).toBe("r100");
});

it("ほかのタブがリモートセッションを選んでも、localhost を出しているタブは替わらない", async () => {
  const { server, open } = tab();
  const { result } = open();
  await waitFor(() => expect(result.current.listed).toBe(true));
  expect(result.current.selected).toBeNull();

  await chooseInAnotherTab(server, "mirage");

  expect(result.current.selected).toBeNull();
});

it.each([
  { shown: "r100", chosen: "r100" },
  { shown: "localhost", chosen: null },
])("$shown を選んだタブは、ほかのタブが別のものを選んだあとで再読み込みしても $shown を出す", async ({ chosen }) => {
  const { server, open } = tab("mirage");
  const before = open();
  await waitFor(() => expect(before.result.current.listed).toBe(true));
  act(() => { before.result.current.select(chosen); });
  await waitFor(() => expect(server.document().state.interface).toEqual(chosen === null ? {} : { runTarget: chosen }));
  await chooseInAnotherTab(server, "mirage");

  before.unmount();
  forgetTabRunTargetForTests();
  const after = open();
  await waitFor(() => expect(after.result.current.listed).toBe(true));

  expect(after.result.current.selected).toBe(chosen);
});

it("新しく開いたタブは、最後に選んだリモートセッションから始まる", async () => {
  const { server, open } = tab();
  const first = open();
  await waitFor(() => expect(first.result.current.listed).toBe(true));
  act(() => { first.result.current.select("mirage"); });
  await waitFor(() => expect(server.document().state.interface).toEqual({ runTarget: "mirage" }));

  first.unmount();
  window.sessionStorage.clear();
  forgetTabRunTargetForTests();
  const second = open();

  await waitFor(() => expect(second.result.current.listed).toBe(true));
  expect(second.result.current.selected).toBe("mirage");
});

it("設定を読めずに localhost で始まったタブは、あとで設定が読めても替わらない", async () => {
  const { open } = tab("r100");
  resetSettingsForTests();
  const readSettings = vi.mocked(apiClient.read).getMockImplementation()!;
  vi.mocked(apiClient.read).mockRejectedValue(new Error("network_request_failed"));
  const { result } = open();
  await act(async () => { await refreshSettings(); });
  expect(result.current.selected).toBeNull();

  vi.mocked(apiClient.read).mockImplementation(readSettings);
  await act(async () => { await refreshSettings(); });

  expect(result.current.selected).toBeNull();
});

it("出しているリモートセッションを外すと localhost に戻り、新しいタブもそれから始まらない", async () => {
  const { server, open } = tab("r100");
  const { result } = open();
  await waitFor(() => expect(result.current.listed).toBe(true));

  await act(async () => { await result.current.remove("r100"); });

  expect(result.current.selected).toBeNull();
  await waitFor(() => expect(server.document().state.interface).toEqual({}));
});

it("ほかのリモートセッションを出したまま外したものから、新しいタブは始まらない", async () => {
  const { server, open } = tab("r100");
  const { result } = open();
  await waitFor(() => expect(result.current.listed).toBe(true));
  act(() => { result.current.select("mirage"); });
  await waitFor(() => expect(server.document().state.interface).toEqual({ runTarget: "mirage" }));
  await chooseInAnotherTab(server, "r100");

  await act(async () => { await result.current.remove("r100"); });

  expect(result.current.selected).toBe("mirage");
  await waitFor(() => expect(server.document().state.interface).toEqual({}));
});

it("出しているリモートセッションをほかのタブが外したあと、このタブで別のものを外しても、localhost に替わらない", async () => {
  const { api, open } = tab("r100");
  const { result } = open();
  await waitFor(() => expect(result.current.listed).toBe(true));
  await api.remove("r100");

  await act(async () => { await result.current.remove("mirage"); });

  expect(result.current.selected).toBe("r100");
  expect(result.current.engines).toEqual(["r100"]);
});

describe("保存していない下書きがあるとき", () => {
  it("出しているリモートセッションを外そうとすると、先に尋ね、外さずに残す", async () => {
    const { api, mayChange, open } = tab("r100");
    const { result } = open();
    await waitFor(() => expect(result.current.listed).toBe(true));
    mayChange.mockReturnValue(false);

    await act(async () => { await result.current.remove("r100"); });

    expect(mayChange).toHaveBeenCalledOnce();
    expect(api.remove).not.toHaveBeenCalled();
    expect(result.current.selected).toBe("r100");
    expect(result.current.engines).toEqual(["r100", "mirage"]);
  });

  it("出していないリモートセッションは、尋ねずに外す", async () => {
    const { mayChange, open } = tab("r100");
    const { result } = open();
    await waitFor(() => expect(result.current.listed).toBe(true));
    mayChange.mockReturnValue(false);

    await act(async () => { await result.current.remove("mirage"); });

    expect(mayChange).not.toHaveBeenCalled();
    expect(result.current.selected).toBe("r100");
    expect(result.current.engines).toEqual(["r100"]);
  });

  it("外す答えを待つあいだに下書きができても、外したものをこのタブの選択に残さない", async () => {
    const { mayChange, open } = tab("r100");
    const { result } = open();
    await waitFor(() => expect(result.current.listed).toBe(true));

    await act(async () => {
      const removed = result.current.remove("r100");
      mayChange.mockReturnValue(false);
      await removed;
    });

    expect(result.current.selected).toBeNull();
    expect(currentTabRunTarget()).toBeNull();
  });
});
