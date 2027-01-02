import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { resetRunTargetNamesForTests, runTargetName } from "../api/runTargetNames";
import type { components } from "../api/schema";
import { resetChosenScreenPresetsForTests } from "../settings/remoteSessionScreenPresets";
import { refreshSettings } from "../settings/settingsStore";
import { forgetTabRunTargetForTests } from "../settings/tabRunTarget";
import { restorePanes } from "../sftp/sftpPaneStorage";
import { fakeSettingsServer } from "../testing/settingsServer";
import { composerDraftOf, keepComposerDraft } from "./composerDrafts";
import { useRenamedRunTargets } from "./useRenamedRunTargets";
import { useRunTargets } from "./useRunTargets";

type Engine = components["schemas"]["RemoteEngine"];

const folderOnRemote = JSON.stringify({ r100: [{ tabs: [{ alias: "web", path: "/srv", sortKey: "name", sortDirection: "ascending", view: "list" }], activeIndex: 0 }] });

beforeEach(resetChosenScreenPresetsForTests);

// renamedServer は、リモートセッションの一覧と、このマシンの接続先を答えるエンジンである。
function renamedServer(stored: Record<string, string> = {}) {
  let engines: Engine[] = [{ alias: "r100", connected: true }, { alias: "dunlin", connected: true }];
  let knownAliases = ["r100", "dunlin"];
  const settings = fakeSettingsServer({ state: { facts: { os: "linux" }, interface: stored } }, {
    read: async (path) => path === "/api/v1/engines" ? { engines } : path.endsWith("/workspaces") ? { workspaces: [] } : { sessions: [], maxSessions: 50 },
    mutate: async (_path, init) => {
      const { alias } = JSON.parse(init.body as string) as { alias: string };
      engines = [...engines, { alias, connected: true }];
      return { alias, connected: true };
    },
  });
  return {
    settings,
    knownAliases: () => knownAliases,
    rename: () => {
      engines = [{ alias: "mirage", connected: true, formerAliases: ["r100"] }, { alias: "dunlin", connected: true }];
      knownAliases = ["mirage", "dunlin"];
    },
    // restart は、エンジンを起動し直す。前の接続名は覚えていない。
    restart: () => { engines = engines.map(({ alias, connected }) => ({ alias, connected })); },
  };
}

function openTab(server: ReturnType<typeof renamedServer>) {
  const readDeclaredAgain = vi.fn();
  const view = renderHook(({ knownAliases }) => {
    const targets = useRunTargets({ translate: (key) => key, enabled: true, localVersion: "v0" });
    useRenamedRunTargets({ engines: targets.engines, knownAliases, readEnginesAgain: targets.readAgain, readDeclaredAgain });
    return targets;
  }, { initialProps: { knownAliases: server.knownAliases() } });
  return { ...view, readDeclaredAgain };
}

async function opened(server: ReturnType<typeof renamedServer>) {
  const tab = openTab(server);
  await waitFor(() => expect(tab.result.current.listed).toBe(true));
  return tab;
}

describe("リモートセッションの接続名が変わると", () => {
  it("出しているリモートセッションを選んだまま、接続名だけが新しくなる", async () => {
    const server = renamedServer({ runTarget: "r100" });
    const { result, readDeclaredAgain } = await opened(server);
    const shown = result.current.selected;
    expect(shown).toBe("r100");

    server.rename();
    act(() => result.current.readAgain());

    await waitFor(() => expect(runTargetName(result.current.selected!)).toBe("mirage"));
    expect(result.current.selected).toBe(shown);
    expect(result.current.engines.map(runTargetName)).toEqual(["mirage", "dunlin"]);
    expect(readDeclaredAgain).toHaveBeenCalled();
  });

  it("sshcエンジンを起動し直したあとで、再読み込みしたタブも、新しく開いたタブも、そのリモートセッションから始まる", async () => {
    const server = renamedServer({ runTarget: "r100" });
    const { result, unmount } = await opened(server);
    server.rename();
    act(() => result.current.readAgain());
    await waitFor(() => expect(server.settings.document().state.interface).toEqual({ runTarget: "mirage" }));
    unmount();
    server.restart();

    for (const startTab of [() => undefined, () => window.sessionStorage.clear()]) {
      startTab();
      forgetTabRunTargetForTests();
      resetRunTargetNamesForTests();
      const tab = await opened(server);
      expect(runTargetName(tab.result.current.selected!)).toBe("mirage");
      tab.unmount();
    }
  });

  it("変わる前の接続名を保存していたタブも、再読み込みすると、そのリモートセッションを出す", async () => {
    const server = renamedServer({ runTarget: "r100" });
    server.rename();

    const { result } = await opened(server);

    expect(runTargetName(result.current.selected!)).toBe("mirage");
  });

  it("入力欄の書きかけの文と、SFTPのタブが、sshcエンジンを起動し直して再読み込みしたあとも残る", async () => {
    const server = renamedServer({ runTarget: "r100", sftpPanesByRunTarget: folderOnRemote });
    const { result, unmount } = await opened(server);
    keepComposerDraft({ runTarget: "r100", sessionId: "s1" }, "調べて");
    server.rename();
    act(() => result.current.readAgain());
    await waitFor(() => expect(Object.keys(JSON.parse(server.settings.document().state.interface?.sftpPanesByRunTarget ?? "{}") as object)).toEqual(["mirage"]));
    expect(composerDraftOf({ runTarget: "r100", sessionId: "s1" })).toBe("調べて");
    unmount();
    server.restart();

    forgetTabRunTargetForTests();
    resetRunTargetNamesForTests();
    const reloaded = (await opened(server)).result.current.selected;
    await act(async () => { await refreshSettings(); });

    expect(composerDraftOf({ runTarget: reloaded, sessionId: "s1" })).toBe("調べて");
    expect(restorePanes(reloaded)[0]?.tabs[0]).toMatchObject({ alias: "web", path: "/srv" });
  });

  it("このマシンの接続先を読み直したときに、次の定期の読み取りを待たずに新しい接続名を知る", async () => {
    const server = renamedServer();
    const { result, rerender } = await opened(server);

    server.rename();
    rerender({ knownAliases: server.knownAliases() });

    await waitFor(() => expect(result.current.engines.map(runTargetName)).toEqual(["mirage", "dunlin"]));
  });

  it("前の接続名で別の接続先を足すと、足したほうを選び、要求もそちらへ送る", async () => {
    const server = renamedServer();
    const { result } = await opened(server);
    server.rename();

    await act(async () => { await result.current.add("r100"); });

    const selected = result.current.selected!;
    expect(result.current.engines.map(runTargetName)).toEqual(["mirage", "dunlin", "r100"]);
    expect(runTargetName(selected)).toBe("r100");
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 404 }));
    vi.mocked(apiClient.read).mockRestore();
    apiClient.setCSRF("token");
    await result.current.api.status(selected).catch(() => undefined);
    expect(sent.mock.calls[0]?.[0]).toBe("/api/v1/engines/r100/status");
    await result.current.api.status("r100").catch(() => undefined);
    expect(sent.mock.calls[1]?.[0]).toBe("/api/v1/engines/mirage/status");
    sent.mockRestore();
    apiClient.clear();
  });
});
