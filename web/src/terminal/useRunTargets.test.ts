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
  const list = () => ({ engines: listed.map((alias) => ({ id: alias, alias, connected: true })) });
  return {
    list: vi.fn(async () => list()),
    add: vi.fn(async (alias: string) => { listed = [...listed, alias]; return { id: alias, alias, connected: true }; }),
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
  const open = (mayChange: (afterDiscard: () => void) => boolean = () => true) =>
    renderHook(() => useRunTargets({ translate: (key) => key, enabled: true, localVersion: "v0", api, mayChange }));
  return { server, api, open };
}

// screenWithDrafts は、保存していない下書きが count 個ある画面の代わりである。破棄してよいかは、1つずつ確かめる。
function screenWithDrafts(count: number) {
  let drafts = count;
  let continuation: () => void = () => undefined;
  return {
    mayChange: (afterDiscard: () => void) => {
      if (drafts === 0) return true;
      continuation = afterDiscard;
      return false;
    },
    discardOne: () => {
      drafts -= 1;
      continuation();
    },
  };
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

it("一覧を読み直しているあいだに足すと、足す前の一覧が遅れて届いても、足したものを出し続ける", async () => {
  const { api, open } = tab();
  const { result } = open();
  await waitFor(() => expect(result.current.listed).toBe(true));
  const beforeAdding = await api.list();
  let answer = () => {};
  vi.mocked(api.list).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(beforeAdding); }));
  act(() => result.current.readAgain());

  await act(async () => { await result.current.add("pelican"); });
  await act(async () => { answer(); });

  expect(result.current.selected).toBe("pelican");
  expect(result.current.engines).toContain("pelican");
});

it("保存していない下書きがあれば替えず、破棄すると、選んだリモートセッションに替えて続きを行う", async () => {
  const screen = screenWithDrafts(1);
  const { result } = tab().open(screen.mayChange);
  await waitFor(() => expect(result.current.listed).toBe(true));
  const whenSelected = vi.fn();

  act(() => { expect(result.current.select("r100", whenSelected)).toBe(false); });
  expect(result.current.selected).toBeNull();
  expect(whenSelected).not.toHaveBeenCalled();

  act(() => screen.discardOne());
  expect(result.current.selected).toBe("r100");
  expect(whenSelected).toHaveBeenCalledOnce();
});

it("下書きが2つあれば、両方を破棄してから替わる", async () => {
  const screen = screenWithDrafts(2);
  const { result } = tab("r100").open(screen.mayChange);
  await waitFor(() => expect(result.current.listed).toBe(true));
  act(() => { result.current.select(null); });

  act(() => screen.discardOne());
  expect(result.current.selected).toBe("r100");

  act(() => screen.discardOne());
  expect(result.current.selected).toBeNull();
});

it("下書きがあるときに足したリモートセッションは、破棄したあとで選ぶ", async () => {
  const screen = screenWithDrafts(1);
  const { result } = tab().open(screen.mayChange);
  await waitFor(() => expect(result.current.listed).toBe(true));
  const whenSelected = vi.fn();

  await act(async () => { expect(await result.current.add("pelican", whenSelected)).toBe(true); });
  expect(result.current.engines).toContain("pelican");
  expect(result.current.selected).toBeNull();

  act(() => screen.discardOne());
  expect(result.current.selected).toBe("pelican");
  expect(whenSelected).toHaveBeenCalledOnce();
});

describe("保存していない下書きがあるとき", () => {
  it("出しているリモートセッションを外そうとすると、先に尋ね、外さずに残す", async () => {
    const mayChange = vi.fn(() => false);
    const { api, open } = tab("r100");
    const { result } = open(mayChange);
    await waitFor(() => expect(result.current.listed).toBe(true));

    await act(async () => { await result.current.remove("r100"); });

    expect(mayChange).toHaveBeenCalledOnce();
    expect(api.remove).not.toHaveBeenCalled();
    expect(result.current.selected).toBe("r100");
    expect(result.current.engines).toEqual(["r100", "mirage"]);
  });

  it("出しているリモートセッションを外すのを止めたあと、下書きを破棄すると、外して localhost に戻る", async () => {
    const screen = screenWithDrafts(1);
    const { api, open } = tab("r100");
    const { result } = open(screen.mayChange);
    await waitFor(() => expect(result.current.listed).toBe(true));
    await act(async () => { await result.current.remove("r100"); });
    expect(api.remove).not.toHaveBeenCalled();

    await act(async () => screen.discardOne());

    expect(api.remove).toHaveBeenCalledExactlyOnceWith("r100");
    expect(result.current.selected).toBeNull();
    expect(result.current.engines).toEqual(["mirage"]);
  });

  it("出していないリモートセッションは、尋ねずに外す", async () => {
    const mayChange = vi.fn(() => false);
    const { result } = tab("r100").open(mayChange);
    await waitFor(() => expect(result.current.listed).toBe(true));

    await act(async () => { await result.current.remove("mirage"); });

    expect(mayChange).not.toHaveBeenCalled();
    expect(result.current.selected).toBe("r100");
    expect(result.current.engines).toEqual(["r100"]);
  });

  it("外す答えを待つあいだに下書きができても、外したものをこのタブの選択に残さない", async () => {
    const mayChange = vi.fn(() => true);
    const { result } = tab("r100").open(mayChange);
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
