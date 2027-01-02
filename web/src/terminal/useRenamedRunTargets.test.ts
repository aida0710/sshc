import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import type { RemoteEngine } from "../api/remoteEngines";
import { resetRunTargetNamesForTests, runTargetName } from "../api/runTargetNames";
import { runTargetTerminalSessionsApi } from "../api/terminalSessions";
import { resetChosenScreenPresetsForTests } from "../settings/remoteSessionScreenPresets";
import { forgetTabRunTargetForTests } from "../settings/tabRunTarget";
import { fakeSettingsServer } from "../testing/settingsServer";
import { useRenamedRunTargets } from "./useRenamedRunTargets";
import { useRunTargets } from "./useRunTargets";

beforeEach(resetChosenScreenPresetsForTests);
afterEach(() => vi.restoreAllMocks());

const engine = (id: string, alias: string): RemoteEngine => ({ id, alias, connected: true });

// thisMachine は、リモートセッションの一覧と、このマシンの接続先を持つエンジンである。足したものには新しい ID を付ける。
function thisMachine(engines: RemoteEngine[], lastChosen = "") {
  let listed = engines;
  let knownAliases = engines.map(({ alias }) => alias);
  fakeSettingsServer({ state: { facts: { os: "linux" }, interface: lastChosen === "" ? {} : { runTarget: lastChosen } } }, {
    read: async (path) => path === "/api/v1/engines" ? { engines: listed } : path.endsWith("/workspaces") ? { workspaces: [] } : { sessions: [], maxSessions: 50 },
    mutate: async (_path, init) => {
      const { alias } = JSON.parse(init.body as string) as { alias: string };
      const added = engine(`added-${listed.length}`, alias);
      listed = [...listed, added];
      return added;
    },
  });
  return {
    knownAliases: () => knownAliases,
    // rename は、接続先 from の接続名を to に変える。to の名前で残っていた行は外れる。
    rename: (from: string, to: string) => {
      listed = listed.filter(({ alias }) => alias !== to).map((each) => each.alias === from ? { ...each, alias: to } : each);
      knownAliases = [...knownAliases.filter((alias) => alias !== from), to];
    },
    addElsewhere: (added: RemoteEngine) => { listed = [...listed, added]; },
  };
}

function openTab(machine: ReturnType<typeof thisMachine>) {
  const readDeclaredAgain = vi.fn();
  const view = renderHook(({ knownAliases }) => {
    const targets = useRunTargets({ translate: (key) => key, enabled: true, localVersion: "v0" });
    useRenamedRunTargets({ hasEngines: targets.engines.length > 0, knownAliases, readEnginesAgain: targets.readAgain, readDeclaredAgain });
    return targets;
  }, { initialProps: { knownAliases: machine.knownAliases() } });
  return { ...view, readDeclaredAgain };
}

async function opened(machine: ReturnType<typeof thisMachine>) {
  const tab = openTab(machine);
  await waitFor(() => expect(tab.result.current.listed).toBe(true));
  return tab;
}

function reload() {
  forgetTabRunTargetForTests();
  resetRunTargetNamesForTests();
}

describe("リモートセッションの接続名が変わると", () => {
  it("出しているリモートセッションを選んだまま、接続名だけが新しくなる", async () => {
    const machine = thisMachine([engine("engine-1", "r100"), engine("engine-2", "dunlin")], "engine-1");
    const { result, readDeclaredAgain } = await opened(machine);
    expect(result.current.selected).toBe("engine-1");
    expect(readDeclaredAgain).not.toHaveBeenCalled();

    machine.rename("r100", "mirage");
    act(() => result.current.readAgain());

    await waitFor(() => expect(runTargetName("engine-1")).toBe("mirage"));
    expect(result.current.selected).toBe("engine-1");
    expect(result.current.engines).toEqual(["engine-1", "engine-2"]);
    expect(readDeclaredAgain).toHaveBeenCalledOnce();
  });

  it("このマシンの接続先を読み直したときに、次の定期の読み取りを待たずに新しい接続名を知る", async () => {
    const machine = thisMachine([engine("engine-1", "r100")]);
    const { rerender } = await opened(machine);

    machine.rename("r100", "mirage");
    rerender({ knownAliases: machine.knownAliases() });

    await waitFor(() => expect(runTargetName("engine-1")).toBe("mirage"));
  });

  it("新しい接続名で残っていた行は消え、一覧を読み直しても、名前を変えたほうを出し続ける", async () => {
    const machine = thisMachine([engine("leftover", "mirage"), engine("engine-1", "r100")], "engine-1");
    const { result } = await opened(machine);

    machine.rename("r100", "mirage");
    for (let reads = 0; reads < 2; reads += 1) {
      await act(async () => { result.current.readAgain(); });
      await waitFor(() => expect(result.current.engines).toEqual(["engine-1"]));
      expect(result.current.selected).toBe("engine-1");
    }
  });
});

describe("前の接続名を別の接続先が使い始めると", () => {
  // 裏にあるタブは、接続名が変わったことを、表に戻るまで知らない。
  it("それを知らないタブも、知ったあとのタブも、出しているリモートセッションへ要求を送る", async () => {
    const machine = thisMachine([engine("engine-1", "r100")], "engine-1");
    const { result } = await opened(machine);
    machine.rename("r100", "mirage");
    machine.addElsewhere(engine("engine-2", "r100"));
    const read = vi.mocked(apiClient.read);
    // 選んでいるリモートセッションのセッションの一覧を読み、要求のパスを返す。
    const pathOfShown = async () => {
      read.mockClear();
      await runTargetTerminalSessionsApi(result.current.selected!).terminalSessions();
      return read.mock.calls[0]?.[0];
    };

    expect(await pathOfShown()).toBe("/api/v1/engines/engine-1/terminal/sessions");
    await act(async () => { result.current.readAgain(); });
    await waitFor(() => expect(runTargetName("engine-1")).toBe("mirage"));
    expect(await pathOfShown()).toBe("/api/v1/engines/engine-1/terminal/sessions");
  });

  it("両方をまとめて知ったタブは、再読み込みしても、前から出していたリモートセッションを出す", async () => {
    const machine = thisMachine([engine("engine-1", "r100")], "engine-1");
    const first = await opened(machine);
    machine.rename("r100", "mirage");
    machine.addElsewhere(engine("engine-2", "r100"));
    await act(async () => { first.result.current.readAgain(); });
    first.unmount();

    reload();
    const { result } = await opened(machine);

    expect(result.current.selected).toBe("engine-1");
    expect(runTargetName("engine-1")).toBe("mirage");
  });

  it("その接続名で足すと、足したほうを選ぶ", async () => {
    const machine = thisMachine([engine("engine-1", "r100")]);
    const { result } = await opened(machine);
    machine.rename("r100", "mirage");

    await act(async () => { await result.current.add("r100"); });

    expect(result.current.selected).toBe("added-1");
    expect(runTargetName("added-1")).toBe("r100");
  });
});

it("一覧から外れたあと、同じ接続名で足し直されても、外れたほうを選んでいたタブは、足し直したほうを選ばない", async () => {
  const first = await opened(thisMachine([engine("engine-1", "r100")], "engine-1"));
  first.unmount();
  reload();

  const { result } = await opened(thisMachine([engine("engine-2", "r100")], "engine-1"));

  expect(result.current.selected).toBeNull();
});
