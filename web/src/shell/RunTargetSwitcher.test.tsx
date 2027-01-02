import { useState } from "react";
import { currentSettings } from "../settings/settingsStore";
import { fakeSettingsServer } from "../testing/settingsServer";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { readRunTargetCompatibility } from "../api/runTargetCompatibility";
import type { HostEntry } from "../api/config";
import type { RemoteEngine, RemoteEnginesApi } from "../api/remoteEngines";
import { learnRunTargetNames } from "../api/runTargetNames";
import { LanguageProvider } from "../i18n/context";
import { engineActionLog } from "../testing/engineActionLog";
import { useRemoteVaultUnlock, type RemoteVaultUnlockState } from "../terminal/useRemoteVaultUnlock";
import type { RunTargetLink } from "../terminal/useRunTargetLink";
import { useRunTargets, type RunTargetsState } from "../terminal/useRunTargets";
import { EngineInfoDialog } from "./EngineInfoDialog";
import { RunTargetSwitcher } from "./RunTargetSwitcher";

const translate = ((key: string, values?: Record<string, string>) =>
  values === undefined ? key : `${key} ${Object.values(values).join(" ")}`) as never;

function enginesApi(overrides: Partial<RemoteEnginesApi> = {}): RemoteEnginesApi {
  return {
    list: vi.fn(async () => ({ engines: [{ id: "r100", alias: "r100", connected: true }] })),
    add: vi.fn(async (alias: string) => ({ id: alias, alias, connected: true })),
    remove: vi.fn(async () => ({ engines: [] })),
    status: vi.fn(),
    control: vi.fn(async () => ({ generation: 1 })),
    actionLog: vi.fn(async () => engineActionLog()),
    unlockVault: vi.fn(async () => undefined),
    ...overrides,
  };
}

function targets(overrides: Partial<RunTargetsState> = {}): RunTargetsState {
  return {
    engines: ["r100"], listed: true, selected: null, problem: null, dismissProblem: vi.fn(), retryProblem: vi.fn(async () => undefined), adding: null,
    select: vi.fn(), add: vi.fn(async () => true), remove: vi.fn(async () => undefined), readAgain: vi.fn(),
    api: enginesApi(), localVersion: "v0.53.0", vaultUnlock: vaultUnlockState(),
    engineInfo: { openFor: null, ask: vi.fn(), close: vi.fn() },
    unread: new Set(),
    others: [],
    ...overrides,
  };
}

function linkState(overrides: Partial<RunTargetLink> = {}): RunTargetLink {
  return { phase: "ready", refusal: null, connectedEngines: new Set(["r100"]), ...overrides };
}

function vaultUnlockState(overrides: Partial<RemoteVaultUnlockState> = {}): RemoteVaultUnlockState {
  return {
    unlockFor: null, revision: 0,
    ask: vi.fn(), close: vi.fn(), unlocked: vi.fn(),
    ...overrides,
  };
}

afterEach(() => vi.restoreAllMocks());

// 互換の番号は、このマシンのエンジンに尋ねる。テストでは答えを決めておく。
vi.mock("../api/runTargetCompatibility", () => ({ readRunTargetCompatibility: vi.fn() }));
beforeEach(() => { vi.mocked(readRunTargetCompatibility).mockResolvedValue({ current: 5 }); });

// incompatibleBy は、互換の番号が違うと断られたこと。番号から、どちらが古いかが分かる。
function incompatibleBy(compatibility: { thisMachine: number; remote: number }) {
  return new ApiError("remote_engine_incompatible", 409, {
    code: "remote_engine_incompatible", message: "request rejected", detail: "v0.51.0", runTargetCompatibility: compatibility,
  });
}

function incompatibleEngine() {
  return new ApiError("remote_engine_incompatible", 409, { code: "remote_engine_incompatible", message: "request rejected", detail: "v0.51.0" });
}

function SwitcherWithDialogs({ state }: { state: RunTargetsState }) {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const engineInfo = { openFor, ask: setOpenFor, close: () => setOpenFor(null) };
  return <RunTargetSwitcher targets={{ ...state, engineInfo }} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />;
}

describe("useRemoteVaultUnlock", () => {
  it("closes the dialog and counts the unlock once the Vault is unlocked", () => {
    const { result } = renderHook(() => useRemoteVaultUnlock());
    act(() => result.current.ask("r100"));
    expect(result.current.unlockFor).toBe("r100");
    act(() => result.current.unlocked());
    expect(result.current.unlockFor).toBeNull();
    expect(result.current.revision).toBe(1);
  });
});

describe("useRunTargets", () => {
  it("remembers the chosen engine and falls back to this machine when it is no longer added", async () => {
    fakeSettingsServer();
    const api = enginesApi();
    const { result } = renderHook(() => useRunTargets({ translate, enabled: true, localVersion: "v1", api }));
    await waitFor(() => expect(result.current.engines).toEqual(["r100"]));
    act(() => { result.current.select("r100"); });
    expect(result.current.selected).toBe("r100");
    expect(currentSettings()?.state.interface?.runTarget).toBe("r100");

    await act(async () => { await result.current.remove("r100"); });
    expect(result.current.selected).toBeNull();
  });

  it("opens engine information when adding a run target reports an incompatible engine", async () => {
    const add = vi.fn().mockRejectedValue(incompatibleEngine());
    const api = enginesApi({ add });
    const { result } = renderHook(() => useRunTargets({ translate, enabled: true, localVersion: "v0.53.0", api }));
    await act(async () => { await result.current.add("r100"); });
    expect(result.current.problem).toBeNull();
    expect(result.current.engineInfo.openFor).toBe("r100");
  });

  it("keeps the reason while the failed addition is tried again, and forgets it once the engine is added", async () => {
    fakeSettingsServer();
    let answer = () => {};
    const add = vi.fn()
      .mockRejectedValueOnce(new ApiError("remote_engine_not_running", 502, null))
      .mockImplementationOnce((alias: string) => new Promise((resolve) => { answer = () => resolve({ id: alias, alias, connected: true }); }));
    const api = enginesApi({ add });
    const { result } = renderHook(() => useRunTargets({ translate, enabled: true, localVersion: "v0.53.0", api }));
    await act(async () => { await result.current.add("r200"); });
    expect(result.current.problem).toMatchObject({ alias: "r200", code: "remote_engine_not_running", action: "add" });

    let retried = Promise.resolve();
    act(() => { retried = result.current.retryProblem(); });
    expect(add).toHaveBeenLastCalledWith("r200");
    expect(result.current.problem).not.toBeNull();
    await act(async () => { answer(); await retried; });
    expect(result.current.problem).toBeNull();
    expect(result.current.selected).toBe("r200");
  });

  it("追加を始めてから接続先が答えるまで、一覧を閉じていても、その接続先に接続中だと出る", async () => {
    fakeSettingsServer();
    let answer = () => {};
    const api = enginesApi({ add: vi.fn((alias: string) => new Promise<RemoteEngine>((resolve) => { answer = () => resolve({ id: alias, alias, connected: true }); })) });
    const { result } = renderHook(() => useRunTargets({ translate, enabled: true, localVersion: "v0.53.0", api }));
    const switcher = () => <RunTargetSwitcher targets={result.current} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />;
    const { rerender } = render(switcher());
    expect(screen.queryByText("Connecting")).not.toBeInTheDocument();

    let added: Promise<unknown> = Promise.resolve();
    act(() => { added = result.current.add("dunlin"); });
    rerender(switcher());
    expect(screen.getByText("Connecting").closest("[role=status]")).toHaveTextContent("dunlin");

    await act(async () => { answer(); await added; });
    rerender(switcher());
    expect(screen.queryByText("Connecting")).not.toBeInTheDocument();
  });

  it("tries a failed removal again on the same engine", async () => {
    const failing = vi.fn().mockRejectedValue(new ApiError("remote_engine_unreachable", 502, null));
    const api = enginesApi({ remove: failing });
    learnRunTargetNames([{ id: "id-of-r100", alias: "r100" }]);
    const { result } = renderHook(() => useRunTargets({ translate, enabled: true, localVersion: "v0.53.0", api }));
    await act(async () => { await result.current.remove("id-of-r100"); });
    expect(result.current.problem).toMatchObject({ alias: "r100", action: "remove", runTarget: "id-of-r100" });

    await act(async () => { await result.current.retryProblem(); });
    expect(failing).toHaveBeenCalledTimes(2);
    expect(failing).toHaveBeenLastCalledWith("id-of-r100");
  });

});

describe("RunTargetSwitcher says how the connection is going", () => {
  const chosen = targets({ selected: "r100" });

  it("names the run target as usual once it answered", () => {
    render(<RunTargetSwitcher targets={chosen} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Choose the remote session engine (now: r100)" })).toHaveTextContent("Remote sessionr100");
  });

  it("says it is connecting while the host has not answered", () => {
    render(<RunTargetSwitcher targets={chosen} link={linkState({ phase: "connecting", connectedEngines: new Set() })} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Choose the remote session engine (now: r100, Connecting)" })).toHaveTextContent("Connectingr100");
  });

  it("says the same while only the engine has not answered", () => {
    render(<RunTargetSwitcher targets={chosen} link={linkState({ phase: "awaitingEngine" })} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Connecting/ })).toBeInTheDocument();
  });

  it("says this machine is loading while its sessions are read", () => {
    render(<RunTargetSwitcher targets={targets()} link={linkState({ phase: "loading" })} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Choose the remote session engine (now: localhost, Loading)" })).toHaveTextContent("Loadinglocalhost");
  });

  it("does not show a green mark for a host it cannot reach, and gives the reason in the list", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("remote_engine_unreachable", 502, { code: "remote_engine_unreachable", message: "request rejected" });
    render(<RunTargetSwitcher targets={chosen} link={linkState({ phase: "refused", refusal, connectedEngines: new Set() })} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Choose the remote session engine (now: r100, Can't connect)" });
    expect(trigger.querySelector("[data-link-mark]")).toHaveAttribute("data-link-mark", "failed");
    await user.click(trigger);
    const list = screen.getByRole("list", { name: "Engines" });
    expect(within(list).getByText("Can't connect")).toBeInTheDocument();
    expect(within(list).getByText("The remote sshc engine cannot be reached. Reconnect, or switch back to localhost.")).toBeInTheDocument();
  });

  it("opens the Vault unlock when the chosen engine that refuses with a locked Vault is pressed again", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("remote_engine_vault_locked", 423, { code: "remote_engine_vault_locked", message: "request rejected" });
    const state = targets({ selected: "r100" });
    const onShowTerminal = vi.fn();
    render(<RunTargetSwitcher targets={state} link={linkState({ phase: "refused", refusal })} aliases={["r100"]} hosts={[]} onShowTerminal={onShowTerminal} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Choose the remote session engine/ }));
    await user.click(screen.getByRole("button", { name: /^r100/ }));
    expect(state.vaultUnlock.ask).toHaveBeenCalledWith("r100");
    expect(state.select).not.toHaveBeenCalled();
    expect(onShowTerminal).not.toHaveBeenCalled();
  });

  it("shows the terminal area, where the refusal and its actions are, when the chosen engine that cannot be reached is pressed again", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("remote_engine_unreachable", 502, { code: "remote_engine_unreachable", message: "request rejected" });
    const state = targets({ selected: "r100" });
    const onShowTerminal = vi.fn();
    render(<RunTargetSwitcher targets={state} link={linkState({ phase: "refused", refusal, connectedEngines: new Set() })} aliases={["r100"]} hosts={[]} onShowTerminal={onShowTerminal} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Choose the remote session engine/ }));
    await user.click(screen.getByRole("button", { name: /^r100/ }));
    expect(onShowTerminal).toHaveBeenCalledOnce();
    expect(state.select).not.toHaveBeenCalled();
  });

  it("names an engine with no Vault yet as such, not as locked, and says what to do in the list", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("remote_engine_vault_missing", 502, { code: "remote_engine_vault_missing", message: "request rejected" });
    render(<RunTargetSwitcher targets={chosen} link={linkState({ phase: "refused", refusal })} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Choose the remote session engine (now: r100, No vault)" });
    await user.click(trigger);
    const list = screen.getByRole("list", { name: "Engines" });
    expect(within(list).getByText("No vault")).toBeInTheDocument();
    expect(within(list).getByText("To use the terminals of the engine on r100, create its vault first in Vault.")).toBeInTheDocument();
  });

  it("shows the terminal area, where the Vault page is opened, when the chosen engine with no Vault yet is pressed again", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("remote_engine_vault_missing", 502, { code: "remote_engine_vault_missing", message: "request rejected" });
    const state = targets({ selected: "r100" });
    const onShowTerminal = vi.fn();
    render(<RunTargetSwitcher targets={state} link={linkState({ phase: "refused", refusal })} aliases={["r100"]} hosts={[]} onShowTerminal={onShowTerminal} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Choose the remote session engine/ }));
    await user.click(screen.getByRole("button", { name: /^r100/ }));
    expect(onShowTerminal).toHaveBeenCalledOnce();
    expect(state.vaultUnlock.ask).not.toHaveBeenCalled();
    expect(state.select).not.toHaveBeenCalled();
  });

  it("names a locked Vault rather than a failed connection", () => {
    const refusal = new ApiError("remote_engine_vault_locked", 423, { code: "remote_engine_vault_locked", message: "request rejected" });
    render(<RunTargetSwitcher targets={chosen} link={linkState({ phase: "refused", refusal })} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Locked/ })).toBeInTheDocument();
  });

  it("marks the other run targets by whether this machine is connected to them", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets({ engines: ["r100", "nas"] })} link={linkState()} aliases={["r100", "nas"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Choose the remote session engine/ }));
    expect(screen.getByRole("button", { name: /^r100/ })).toHaveTextContent("Connected");
    expect(screen.getByRole("button", { name: /^nas/ })).toHaveTextContent("Not connected");
    expect(screen.getByRole("button", { name: /^nas/ }).querySelector("[data-link-mark]")).toHaveAttribute("data-link-mark", "idle");
    expect(screen.getByRole("button", { name: /^localhost/ })).toHaveTextContent("the client");
  });
});

describe("RunTargetSwitcher", () => {
  it("ほかのタブで接続名を変えると、選んでいる名前、未読の印の付いた行、接続設定を開く項目が、新しい接続名になる", async () => {
    learnRunTargetNames([{ id: "engine-1", alias: "r100" }, { id: "engine-2", alias: "dunlin" }]);
    const onOpenConnectionSettings = vi.fn();
    const connection = { identity: { path: "config", alias: "mirage" } } as HostEntry;
    render(
      <LanguageProvider initial="en">
        <RunTargetSwitcher targets={targets({ engines: ["engine-1", "engine-2"], selected: "engine-2", unread: new Set(["engine-1"]) })} link={linkState()} aliases={[]} hosts={[connection]} onShowTerminal={vi.fn()} onOpenConnectionSettings={onOpenConnectionSettings} />
      </LanguageProvider>,
    );
    const user = userEvent.setup();

    act(() => learnRunTargetNames([{ id: "engine-1", alias: "mirage" }, { id: "engine-2", alias: "pelican" }]));

    await user.click(screen.getByRole("button", { name: /now: pelican/ }));
    const row = within(screen.getByRole("list", { name: "Engines" })).getByRole("button", { name: /^mirage.*New notifications/ });
    expect(row).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for engine mirage" }));
    await user.click(await screen.findByRole("menuitem", { name: "Open connection settings (back to localhost)" }));
    expect(onOpenConnectionSettings).toHaveBeenCalledWith(connection.identity);
  });

  it("marks the switch and the engine whose terminals sent a notification nobody has seen", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets({ unread: new Set(["r100"]) })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: /^Choose the remote session engine/ });
    expect(within(trigger).getByText("Another engine has new notifications")).toBeInTheDocument();
    await user.click(trigger);
    const list = screen.getByRole("list", { name: "Engines" });
    expect(within(list).getByRole("button", { name: /^r100.*New notifications/ })).toBeInTheDocument();
  });

  it("marks localhost when one of its terminals sent a notification while a remote session is chosen", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets({ selected: "r100", unread: new Set([null]) })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: /^Choose the remote session engine/ });
    expect(within(trigger).getByText("Another engine has new notifications")).toBeInTheDocument();
    await user.click(trigger);
    const list = screen.getByRole("list", { name: "Engines" });
    expect(within(list).getByRole("button", { name: /^localhost.*New notifications/ })).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /^r100.*New notifications/ })).toBeNull();
  });

  it("chooses an engine from the list that opens upward", async () => {
    const user = userEvent.setup();
    const state = targets();
    render(<RunTargetSwitcher targets={state} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    const list = screen.getByRole("list", { name: "Engines" });
    await user.click(within(list).getByRole("button", { name: /^r100/ }));
    expect(state.select).toHaveBeenCalledWith("r100", expect.any(Function));
  });

  it("下書きの破棄を確かめているあいだは画面を移らず、エンジンが替わったらターミナルの領域を見せる", async () => {
    const user = userEvent.setup();
    let discardDraft: () => void = () => undefined;
    const select = vi.fn((_alias: string | null, whenSelected?: () => void) => {
      if (whenSelected !== undefined) discardDraft = whenSelected;
      return false;
    });
    const onShowTerminal = vi.fn();
    render(<RunTargetSwitcher targets={targets({ select })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={onShowTerminal} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    await user.click(within(screen.getByRole("list", { name: "Engines" })).getByRole("button", { name: /^r100/ }));
    expect(onShowTerminal).not.toHaveBeenCalled();

    act(() => discardDraft());
    expect(onShowTerminal).toHaveBeenCalledOnce();
  });

  const notRunning = { message: "The sshc engine is not running on r100.", alias: "r100", code: "remote_engine_not_running", action: "add" } as const;

  it("says the engine is not running and folds the commands that start it under How to fix", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets({ problem: notRunning })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const notice = screen.getByRole("alert");
    expect(within(notice).getByText("The sshc engine is not running")).toBeVisible();
    expect(within(notice).getByText("r100")).toBeVisible();
    expect(within(notice).getByText("sshc service install")).not.toBeVisible();
    await user.click(within(notice).getByText("How to fix"));
    expect(within(notice).getByText("sshc service install")).toBeVisible();
    expect(within(notice).getByText("sshc open")).toBeVisible();
  });

  it("shows another reason as it is", () => {
    const problem = { message: "The SSH server on r100 does not allow forwarding.", alias: "r100", code: "remote_engine_forwarding_refused", action: "add" } as const;
    render(<RunTargetSwitcher targets={targets({ problem })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The SSH server on r100 does not allow forwarding.");
    expect(screen.queryByText("How to fix")).not.toBeInTheDocument();
  });

  it("shows it is waiting while the failed step is tried again", async () => {
    const user = userEvent.setup();
    let finish = () => {};
    const retryProblem = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<RunTargetSwitcher targets={targets({ problem: notRunning, retryProblem })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const tryAgain = screen.getByRole("button", { name: "Try again" });
    await user.click(tryAgain);
    expect(retryProblem).toHaveBeenCalledOnce();
    expect(tryAgain).toHaveAttribute("aria-busy", "true");
    await act(async () => { finish(); });
    expect(tryAgain).not.toHaveAttribute("aria-busy");
  });

  it("失敗の知らせが出たまま、一覧から別の接続先を追加すると、知らせが消えて接続中と出る", async () => {
    fakeSettingsServer();
    const user = userEvent.setup();
    const add = vi.fn().mockRejectedValueOnce(new ApiError("remote_engine_unreachable", 502, null)).mockImplementationOnce(() => new Promise<void>(() => {}));
    function LiveSwitcher() {
      const state = useRunTargets({ translate, enabled: true, localVersion: "v0.53.0", api });
      return <RunTargetSwitcher targets={state} link={linkState()} aliases={["pelican", "dunlin"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />;
    }
    const api = enginesApi({ add });
    render(<LiveSwitcher />);
    const addFromList = async (alias: string) => {
      if (screen.queryByRole("button", { name: /^Add an engine/ }) === null) await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
      await user.click(screen.getByRole("button", { name: /^Add an engine/ }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: new RegExp(alias) }));
    };
    await addFromList("pelican");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await addFromList("dunlin");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("dunlin").closest("[role=status]")).toHaveTextContent("Connecting");
  });

  it("lets the reason an engine could not be added be dismissed", async () => {
    const user = userEvent.setup();
    const state = targets({ problem: notRunning });
    render(<RunTargetSwitcher targets={state} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Hide this notice" }));
    expect(state.dismissProblem).toHaveBeenCalledOnce();
  });

  it("moves the focus into the list it opens, steps through it with the arrow keys and gives it back on Escape", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets({ engines: ["r100", "mirage"], selected: "r100" })} link={linkState()} aliases={["r100", "mirage"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: /^Choose the remote session engine/ });
    trigger.focus();
    await user.keyboard("{Enter}");
    const list = screen.getByRole("list", { name: "Engines" });
    // 開いたときは、選んでいるものにフォーカスを置く。
    expect(within(list).getByRole("button", { name: /^r100/ })).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(within(list).getByRole("button", { name: /^mirage/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Add an engine…" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(within(list).getByRole("button", { name: /^localhost/ })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("button", { name: "Add an engine…" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("list", { name: "Engines" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("offers removing an engine, not this machine", async () => {
    const user = userEvent.setup();
    const state = targets();
    render(<RunTargetSwitcher targets={state} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    expect(screen.getAllByRole("button", { name: /^Actions for engine/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Actions for engine r100" }));
    await user.click(screen.getByRole("menuitem", { name: "Remove from the list" }));
    expect(state.remove).toHaveBeenCalledWith("r100");
  });

  it("opens an engine's actions as a menu over the list, and the list stays open behind it", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets()} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    const list = screen.getByRole("list", { name: "Engines" });
    await user.click(within(list).getByRole("button", { name: "Actions for engine r100" }));
    expect(screen.getByRole("menu", { name: "Actions for engine r100" })).toBeInTheDocument();
    expect(list).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("list", { name: "Engines" })).toBeInTheDocument();

    // On a PC-sized screen the 「…」 shows only under the pointer; a right click on the row opens the same menu.
    await user.pointer({ keys: "[MouseRight]", target: within(list).getByRole("button", { name: /^r100/ }) });
    expect(screen.getByRole("menu", { name: "Actions for engine r100" })).toBeInTheDocument();
  });

  // 色などの設定は、このマシンの Connections の接続先にある。リモートセッションを選んでいる間は localhost に戻って開くと言う。
  it("opens the settings of the engine's connection on this machine, saying it goes back to localhost while a remote session is chosen", async () => {
    const user = userEvent.setup();
    const onOpenConnectionSettings = vi.fn();
    const r100 = { identity: { path: "conf.d/20-lab.conf", alias: "r100" } } as HostEntry;
    render(<RunTargetSwitcher targets={targets({ selected: "r100" })} link={linkState()} aliases={["r100"]} hosts={[r100]} onShowTerminal={vi.fn()} onOpenConnectionSettings={onOpenConnectionSettings} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    await user.click(screen.getByRole("button", { name: "Actions for engine r100" }));
    await user.click(screen.getByRole("menuitem", { name: "Open connection settings (back to localhost)" }));
    expect(onOpenConnectionSettings).toHaveBeenCalledWith({ path: "conf.d/20-lab.conf", alias: "r100" });
  });

  it("does not offer the connection settings of an engine whose connection this machine no longer has", async () => {
    const user = userEvent.setup();
    render(<RunTargetSwitcher targets={targets()} link={linkState()} aliases={[]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    await user.click(screen.getByRole("button", { name: "Actions for engine r100" }));
    expect(screen.getByRole("menu", { name: "Actions for engine r100" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /^Open connection settings/ })).toBeNull();
  });

  it("shows the engine's version, Vault and sessions, and restarts it after saying its sessions end", async () => {
    // A compatible engine of another version answers its status; only the
    // version line says that this machine differs.
    const user = userEvent.setup();
    const control = vi.fn(async () => ({ generation: 1 }));
    const actionLog = vi.fn(async () => engineActionLog({ action: "restart", output: "restarted sshc.service" }));
    const status = vi.fn(async () => ({ version: "v0.51.0", vault: true, unlocked: false, passwordless: false, sessions: 3 }));
    const state = targets({ api: enginesApi({ control, actionLog, status }) });
    render(<SwitcherWithDialogs state={state} />);
    await user.click(screen.getByRole("button", { name: /^Choose the remote session engine/ }));
    await user.click(screen.getByRole("button", { name: "Actions for engine r100" }));
    await user.click(screen.getByRole("menuitem", { name: "Engine information…" }));

    const dialog = await screen.findByRole("dialog", { name: "Engine on r100" });
    await within(dialog).findByText("v0.51.0");
    expect(within(dialog).getByText("the client runs v0.53.0")).toBeInTheDocument();
    expect(within(dialog).queryByText(/Cannot connect to r100/)).not.toBeInTheDocument();
    expect(within(dialog).getByText("locked")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Restart" }));
    const confirm = screen.getByRole("dialog", { name: "Restart the engine on r100?" });
    expect(await within(confirm).findByText("All 3 sessions running on r100 will end. A password-protected vault will lock.")).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Restart" }));

    expect(control).toHaveBeenCalledWith("r100", "restart");
    expect(await screen.findByRole("status")).toHaveTextContent("Restarted.");
    expect(screen.getByRole("log", { name: "Output of sshc on that host" })).toHaveTextContent("restarted sshc.service");
  });

  it("unlocks the run target's Vault with the password and says when it is wrong", async () => {
    const user = userEvent.setup();
    const unlockVault = vi.fn(async (_alias: string, passphrase: string) => {
      if (passphrase !== "correct horse battery") {
        throw new ApiError("remote_engine_wrong_passphrase", 403, { code: "remote_engine_wrong_passphrase", message: "request rejected" });
      }
    });
    const vaultUnlock = vaultUnlockState({ unlockFor: "r100" });
    const status = vi.fn(async () => ({ version: "v0.53.0", vault: true, unlocked: false, passwordless: false, sessions: 2 }));
    render(<RunTargetSwitcher targets={targets({ api: enginesApi({ unlockVault, status }), vaultUnlock })} link={linkState()} aliases={["r100"]} hosts={[]} onShowTerminal={vi.fn()} onOpenConnectionSettings={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: "Unlock the vault on r100" });
    const field = within(dialog).getByLabelText("Vault password for r100");
    await waitFor(() => expect(field).toBeEnabled());
    await user.type(field, "wrong");
    await user.click(within(dialog).getByRole("button", { name: "Unlock" }));
    expect(await within(dialog).findByText("The vault password for r100 is wrong.")).toBeInTheDocument();
    expect(vaultUnlock.unlocked).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, "correct horse battery{Enter}");
    await waitFor(() => expect(vaultUnlock.unlocked).toHaveBeenCalledTimes(1));
    expect(unlockVault).toHaveBeenLastCalledWith("r100", "correct horse battery");
  });
});

describe("EngineInfoDialog", () => {
  it("shows both versions and clears the update prompt once the updated engine answers", async () => {
    const user = userEvent.setup();
    const status = vi.fn().mockRejectedValueOnce(incompatibleEngine()).mockResolvedValue({
      version: "v0.53.0", vault: true, unlocked: true, passwordless: true, sessions: 0,
    });
    const api = enginesApi({ status });
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api })} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    const prompt = "Cannot connect to r100 because its sshc version does not work with the client’s. Update it?";
    expect(await within(dialog).findByText(prompt)).toBeInTheDocument();
    expect(within(dialog).getAllByText("Version")).toHaveLength(1);
    expect(within(dialog).getByText("v0.51.0")).toBeInTheDocument();
    expect(within(dialog).getByText("the client runs v0.53.0")).toBeInTheDocument();
    expect(within(dialog).queryByText("Vault")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Update" }));
    const confirmation = screen.getByRole("dialog", { name: "Update sshc on r100?" });
    expect(within(confirmation).getByText(/Every session/)).toBeInTheDocument();
    await user.click(within(confirmation).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(within(dialog).queryByText(prompt)).not.toBeInTheDocument());
    expect(api.control).toHaveBeenCalledWith("r100", "update");
    expect(within(dialog).getAllByText("Version")).toHaveLength(1);
    expect(within(dialog).getByText("v0.53.0")).toBeInTheDocument();
    expect(within(dialog).getByText("Vault")).toBeInTheDocument();
  });

  it("names the older engine, and says in the confirmation how its compatibility changes", async () => {
    const user = userEvent.setup();
    vi.mocked(readRunTargetCompatibility).mockResolvedValue({ current: 5, latest: { version: "v0.53.0", compatibility: 5 } });
    const api = enginesApi({ status: vi.fn().mockRejectedValue(incompatibleBy({ thisMachine: 5, remote: 4 })) });
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api })} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    expect(await within(dialog).findByText(/its sshc is the older one .* Update it\?/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Update" }));
    const confirmation = screen.getByRole("dialog", { name: "Update sshc on r100?" });
    await waitFor(() => expect(confirmation).toHaveTextContent("Remote session compatibility: 4 → 5"));
    expect(confirmation).toHaveTextContent("r100 can be used as a remote session");
  });

  it("says to update this machine when this machine is the older side", async () => {
    const api = enginesApi({ status: vi.fn().mockRejectedValue(incompatibleBy({ thisMachine: 5, remote: 6 })) });
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api })} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    expect(await within(dialog).findByText(/the client’s sshc is the older one .* Updating r100 does not help\./)).toBeInTheDocument();
  });

  it("says the engine is not running with the commands that start it, without naming the host again", async () => {
    const user = userEvent.setup();
    const status = vi.fn().mockRejectedValue(new ApiError("remote_engine_not_running", 502, null));
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api: enginesApi({ status }) })} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    const notice = await within(dialog).findByRole("alert");
    expect(within(notice).getByText("The sshc engine is not running")).toBeVisible();
    expect(within(notice).queryByText("r100")).not.toBeInTheDocument();
    await user.click(within(notice).getByText("How to fix"));
    expect(within(notice).getByText("sshc service install")).toBeVisible();
  });

  it("names the sessions on the run target that stopping it ends, and keeps to the count when they cannot be read", async () => {
    const user = userEvent.setup();
    const status = vi.fn(async () => ({ version: "v0.53.0", vault: true, unlocked: true, passwordless: true, sessions: 1 }));
    const running = { id: "one", kind: "ssh", alias: "orchid", workspaceId: "default", title: "deploy", startedAt: "2026-10-28T09:00:00Z", state: "connected", problem: "" } as const;
    const terminalSessions = vi.fn().mockResolvedValueOnce({ sessions: [running], maxSessions: 12 }).mockRejectedValueOnce(new Error("vault_locked"));
    const terminalSessionsOf = vi.fn(() => ({ terminalSessions, terminalKeptShells: vi.fn().mockResolvedValue(["one"]) }));
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api: enginesApi({ status }) })} onClose={vi.fn()} terminalSessionsOf={terminalSessionsOf} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    await within(dialog).findByText("v0.53.0");

    await user.click(within(dialog).getByRole("button", { name: "Stop" }));
    let confirmation = screen.getByRole("dialog", { name: /^Stop the engine on r100/ });
    const listed = await within(confirmation).findByRole("list", { name: "Sessions that end" });
    expect(within(listed).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["deployorchid"]);
    expect(terminalSessionsOf).toHaveBeenCalledWith("r100");
    await user.click(within(confirmation).getByRole("button", { name: "Cancel" }));

    await user.click(within(dialog).getByRole("button", { name: "Stop" }));
    confirmation = screen.getByRole("dialog", { name: /^Stop the engine on r100/ });
    await waitFor(() => expect(terminalSessions).toHaveBeenCalledTimes(2));
    expect(within(confirmation).queryByRole("list")).not.toBeInTheDocument();
    expect(within(confirmation).getByText("All 1 sessions running on r100 will end.")).toBeInTheDocument();
    expect(within(confirmation).getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("says which sessions a restart of the run target ends, and that its local shells stay", async () => {
    const user = userEvent.setup();
    const status = vi.fn(async () => ({ version: "v0.53.0", vault: true, unlocked: true, passwordless: true, sessions: 2 }));
    const running = { id: "one", kind: "ssh", alias: "orchid", workspaceId: "default", title: "deploy", startedAt: "2026-10-28T09:00:00Z", state: "connected", problem: "" } as const;
    const shell = { ...running, id: "two", kind: "shell", title: "notes" } as const;
    const terminalSessions = vi.fn().mockResolvedValueOnce({ sessions: [running, shell], maxSessions: 12 }).mockResolvedValueOnce({ sessions: [shell], maxSessions: 12 });
    const terminalSessionsOf = () => ({ terminalSessions, terminalKeptShells: vi.fn().mockResolvedValue(["two"]) });
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api: enginesApi({ status }) })} onClose={vi.fn()} terminalSessionsOf={terminalSessionsOf} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    await within(dialog).findByText("v0.53.0");

    await user.click(within(dialog).getByRole("button", { name: "Restart" }));
    let confirmation = screen.getByRole("dialog", { name: "Restart the engine on r100?" });
    const listed = await within(confirmation).findByRole("list", { name: "Sessions that end" });
    expect(within(listed).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["deployorchid"]);
    expect(within(confirmation).getByText("1 of the sessions running on r100 will end.")).toBeInTheDocument();
    expect(within(confirmation).getByText("Local shells that stay open across the restart: 1")).toBeInTheDocument();
    await user.click(within(confirmation).getByRole("button", { name: "Cancel" }));

    await user.click(within(dialog).getByRole("button", { name: "Restart" }));
    confirmation = screen.getByRole("dialog", { name: "Restart the engine on r100?" });
    expect(await within(confirmation).findByText("Local shells that stay open across the restart: 1")).toBeInTheDocument();
    expect(within(confirmation).queryByRole("list")).not.toBeInTheDocument();
    expect(within(confirmation).queryByText(/will end/)).not.toBeInTheDocument();
  });

  it("keeps the version prompt and allows another update when the update fails", async () => {
    const user = userEvent.setup();
    const api = enginesApi({ status: vi.fn().mockRejectedValue(incompatibleEngine()), actionLog: vi.fn().mockResolvedValue(engineActionLog({ succeeded: false, output: "update failed" })) });
    render(<EngineInfoDialog runTarget="r100" targets={targets({ api })} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Engine on r100" });
    await within(dialog).findByText("v0.51.0");
    await user.click(within(dialog).getByRole("button", { name: "Update" }));
    await user.click(within(screen.getByRole("dialog", { name: "Update sshc on r100?" })).getByRole("button", { name: "Update" }));
    expect(await within(dialog).findByText("sshc on that host failed. Check its output.")).toBeInTheDocument();
    expect(within(dialog).getByText(/Cannot connect to r100/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Update" })).toBeEnabled();
  });
});
