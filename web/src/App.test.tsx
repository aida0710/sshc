import { StrictMode, useEffect, useState } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { vaultStatePollIntervalMs } from "./session/useAppSession";
import type { InspectorContent } from "./ui/Inspector";
import { LanguageProvider, useTranslate } from "./i18n/context";
import { ThemeProvider } from "./theme/context";
import { showRunTargetForTests } from "./settings/settingsStore";
import { ja } from "./i18n/messages";
import { ApiError, apiClient } from "./api/client";
import { announceVaultLocked, announceVaultUnlocked, observeVaultUnlocked } from "./secrets/vaultLockSignal";
import type { PasswordVaultStatus } from "./api/vault";
import { fakeAndroidBridge } from "./android/fakeAndroidBridge";
import { vaultStatus } from "./testing/vaultStatus";
import { terminalSessionsApi, type TerminalSession } from "./api/terminalSessions";
import { terminalWorkspacesApi } from "./api/terminalWorkspaces";
import { localHostAlias } from "./sftp/localHost";
import { PageHeader } from "./ui/page";

type BroadcastListener = (event: MessageEvent<unknown>) => void;

class FakeBroadcastChannel {
  static channels: FakeBroadcastChannel[] = [];
  readonly listeners = new Set<BroadcastListener>();
  closed = false;

  constructor(readonly name: string) {
    FakeBroadcastChannel.channels.push(this);
  }

  postMessage(data: unknown) {
    for (const channel of FakeBroadcastChannel.channels) {
      if (channel !== this && channel.name === this.name && !channel.closed) {
        for (const listener of channel.listeners) listener(new MessageEvent("message", { data }));
      }
    }
  }

  addEventListener(_type: "message", listener: BroadcastListener) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "message", listener: BroadcastListener) {
    this.listeners.delete(listener);
  }

  close() {
    this.closed = true;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

vi.mock("./connections/ConnectionsPage", () => ({
  ConnectionsPage: ({
    onInspector,
    creationDraft,
    onCreationDraftChange,
    onNavigateForCreation,
    location,
    onNavigateLocation,
    onNavigationBlockerChange,
    preferredKey,
    onPreferredKeyApplied,
  }: {
    onInspector: (content: InspectorContent) => void;
    creationDraft?: { alias: string } | null;
    onCreationDraftChange?: (draft: Record<string, string> | null) => void;
    onNavigateForCreation?: (section: "Keys") => void;
    location?: { pathname: string; search: string };
    onNavigateLocation?: (url: string, options?: { replace?: boolean }) => void;
    onNavigationBlockerChange?: (
      blocker: ((next: { pathname: string; search: string }) => boolean) | null,
    ) => void;
    preferredKey?: { privateKeyId: string; privateRelativePath: string } | null;
    onPreferredKeyApplied?: () => void;
  }) => {
    useEffect(() => {
      if (location?.pathname === "/connections") {
        onNavigateLocation?.("/connections/servers", { replace: true });
      }
    }, [location?.pathname, onNavigateLocation]);
    return <div>
      {/* The page's heading is where a wide screen shows the inspector's toggle. */}
      <PageHeader title="Connections" />
      connections panel
      <span>{`connection location ${location?.pathname ?? "missing"}${location?.search ?? ""}`}</span>
      <span>{`preferred connection key ${preferredKey?.privateRelativePath ?? "none"}`}</span>
      <button type="button" onClick={onPreferredKeyApplied}>consume connection key</button>
      {creationDraft === null || creationDraft === undefined ? null : <span>{`draft ${creationDraft.alias}`}</span>}
      <button type="button" onClick={() => onInspector({ label: "Display and classification", attention: true, body: <p>inspector body</p> })}>
        offer inspector
      </button>
      <button
        type="button"
        onClick={() => onNavigateLocation?.("/connections/servers?path=config&host=build01&panel=advanced&advanced=directives")}
      >
        open routed host
      </button>
      <button type="button" onClick={() => onNavigationBlockerChange?.(() => false)}>
        block connection navigation
      </button>
      <button type="button" onClick={() => onNavigationBlockerChange?.(null)}>
        allow connection navigation
      </button>
      <button
        type="button"
        onClick={() => {
          onCreationDraftChange?.({
            alias: "lab-node", group: "", hostName: "host.example", user: "", port: "",
            authentication: "dedicated_password", savedCredential: "", newCredential: "", keyId: "",
          });
          onNavigateForCreation?.("Keys");
        }}
      >
        open key prerequisite
      </button>
    </div>;
  },
}));
vi.mock("./explorer/ConfigExplorer", () => ({
  ConfigExplorer: ({ target }: { target?: { path: string; line: number } | null }) => (
    <div>{`config panel ${target === null || target === undefined ? "no target" : `${target.path}:${target.line}`}`}</div>
  ),
}));
vi.mock("./history/HistoryPanel", () => ({ HistoryPanel: () => <div>history panel</div> }));
vi.mock("./keys/KeysScreen", () => ({
  KeysScreen: ({
    onAssignGeneratedKey,
    onInstallGeneratedKey,
  }: {
    onAssignGeneratedKey?: (key: { privateKeyId: string; privateRelativePath: string }) => void;
    onInstallGeneratedKey?: (key: { publicRelativePath: string }) => void;
  }) => (
    <div>
      keys panel
      <button type="button" onClick={() => onAssignGeneratedKey?.({ privateKeyId: "key-new", privateRelativePath: "id_new" })}>
        hand key to connection
      </button>
      <button type="button" onClick={() => onInstallGeneratedKey?.({ publicRelativePath: "id_new.pub" })}>
        hand key to server
      </button>
    </div>
  ),
}));
vi.mock("./diagnostics/DiagnosticsPanel", () => ({ DiagnosticsPanel: () => <div>diagnostics panel</div> }));
vi.mock("./sftp/SFTPWorkspace", () => ({
  SFTPWorkspace: ({ onOpenTerminal }: { onOpenTerminal: (alias: string, cwd: string) => Promise<void> }) => <div>
    <button type="button" onClick={() => void onOpenTerminal(localHostAlias, "C:/Users/engine/project's work")}>
      open engine folder
    </button>
    <button type="button" onClick={() => void onOpenTerminal("gallery-web", "/srv/project's work")}>
      open remote folder
    </button>
  </div>,
}));
vi.mock("./shell/TerminalScreen", async (importOriginal) => ({
  ...await importOriginal<typeof import("./shell/TerminalScreen")>(),
  TerminalScreen: ({ activeSessionId }: { activeSessionId: string | null }) => <div>{`terminal session ${activeSessionId}`}</div>,
}));
vi.mock("./settings/SettingsPanel", () => ({
  SettingsPanel: ({ page = "All" }: { page?: string }) => {
    const [draft, setDraft] = useState("");
    return (
      <div>
        <h2>{page}</h2>
        <section aria-label={page}>
          settings panel
          <label>
            settings draft
            <input value={draft} onChange={(event) => setDraft(event.target.value)} />
          </label>
        </section>
      </div>
    );
  },
}));
vi.mock("./secrets/SecretsPanel", () => ({
  SecretsPanel: ({ onLock, kind }: { onLock: () => void; kind: string }) => (
    <div>
      <span>{`vault fixture ${kind}`}</span>
      <button type="button" onClick={onLock}>lock fixture</button>
    </div>
  ),
}));
vi.mock("./knownhosts/KnownHostsPanel", () => ({ KnownHostsPanel: () => <div>known hosts panel</div> }));
vi.mock("./remotekeys/RemoteKeyPanel", () => ({
  RemoteKeyPanel: ({
    preferredPublicKeyPath,
    onPreferredPublicKeyHandled,
  }: {
    preferredPublicKeyPath?: string | null;
    onPreferredPublicKeyHandled?: () => void;
  }) => (
    <div>
      {`remote keys panel ${preferredPublicKeyPath ?? "no key"}`}
      <button type="button" onClick={onPreferredPublicKeyHandled}>consume public key</button>
    </div>
  ),
}));
// LockedVaultOwner は、ロック画面が、どのマシンの Vault のこととして文を出すかを見せる。
function LockedVaultOwner() {
  return <span>{useTranslate()("lock.explainPasswordless")}</span>;
}

vi.mock("./secrets/LockScreen", () => ({
  LockScreen: ({ exists, onOpen }: {
    exists: boolean;
    onOpen: (status?: { migratedFromVersion?: number; migratedToVersion?: number }) => void;
  }) => (
    <div>
      <span>{exists ? "existing vault fixture" : "new vault fixture"}</span>
      <LockedVaultOwner />
      <button type="button" onClick={() => onOpen()}>unlock fixture</button>
      <button type="button" onClick={() => onOpen({ migratedFromVersion: 4, migratedToVersion: 5 })}>
        migrate fixture
      </button>
    </div>
  ),
}));

const csrfToken = "c".repeat(43);

async function openFromMenu(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole("link", { name: "Menu" }));
  const menu = await screen.findByRole("region", { name: "Menu" });
  await user.click(within(menu).getByRole("link", { name: `Open ${label}` }));
}

afterEach(() => {
  apiClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeBroadcastChannel.channels = [];
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

describe("App", () => {
  it.each([
    { button: "open engine folder", kind: "shell", cwd: "C:/Users/engine/project's work" },
    { button: "open remote folder", kind: "ssh", alias: "gallery-web", cwd: "/srv/project's work" },
  ] as const)("opens $button in the matching terminal kind", async ({ button, kind, cwd, ...identity }) => {
    const opened: TerminalSession = {
      id: "folder-session", kind, workspaceId: "default", title: "folder-session", ...identity,
      startedAt: "2026-10-10T00:00:00Z", state: "connected", problem: "",
    };
    const open = vi.spyOn(terminalSessionsApi, "openTerminalSession").mockResolvedValue({ session: opened, streamTicket: "fixture" });
    vi.spyOn(terminalSessionsApi, "terminalSessions").mockResolvedValue({ sessions: [opened], maxSessions: 50 });
    const user = userEvent.setup();
    render(<App bootstrap={vi.fn().mockResolvedValue({ csrfToken })} health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })} vault={() => Promise.resolve(vaultStatus())} />);
    await user.click(await screen.findByRole("link", { name: "SFTP" }));
    await user.click(await screen.findByRole("button", { name: button }));
    expect(open).toHaveBeenCalledWith({ kind, cwd, ...identity });
    expect(await screen.findByText("terminal session folder-session")).toBeVisible();
    expect(window.location.pathname).toBe("/terminal");
  });

  it("同じフォルダのローカルシェルが2つあると、サイドバーの2つ目の行の名前に番号が付く", async () => {
    const shellAtHome = (id: string, startedAt: string): TerminalSession => ({
      id, kind: "shell", workspaceId: "default", title: "bash", startedAt, state: "connected", problem: "",
      presentation: { displayTitle: "bash ~", titleSource: "program", titlePinned: false, program: "bash", directory: "~" },
    });
    const sessions = [shellAtHome("first", "2027-01-02T09:00:00Z"), shellAtHome("second", "2027-01-02T09:01:00Z")];
    vi.spyOn(terminalSessionsApi, "terminalSessions").mockResolvedValue({ sessions, maxSessions: 50 });
    vi.spyOn(terminalWorkspacesApi, "list").mockResolvedValue({ workspaces: [{ id: "default", name: "", hidden: false, builtIn: true }], maxWorkspaces: 50 });
    render(<App bootstrap={vi.fn().mockResolvedValue({ csrfToken })} health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })} vault={() => Promise.resolve(vaultStatus())} />);

    const rows = await screen.findByRole("list", { name: "Open sessions" });
    expect(within(rows).getAllByRole("button", { name: /^bash/ }).map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^bash ~localhost/), expect.stringMatching(/^bash ~ 2localhost/),
    ]);
  });

  it("unmounts the ready UI when vault-state polling observes a lock", async () => {
    let poll: (() => void) | null = null;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
      if (delay === vaultStatePollIntervalMs && typeof handler === "function") {
        poll = handler;
      }
      return originalSetInterval(handler, delay, ...args) as unknown as ReturnType<typeof setInterval>;
    });
    const vault = vi.fn()
      .mockResolvedValueOnce(vaultStatus())
      .mockResolvedValue(vaultStatus({ unlocked: false }));

    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );

    expect(await screen.findByRole("heading", { name: "sshc" })).toBeInTheDocument();
    await waitFor(() => expect(poll).not.toBeNull());
    await act(async () => {
      poll?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(await screen.findByText("existing vault fixture")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "sshc" })).toBeNull();
  });

  it("keeps the app on screen but takes no input on resume, and coalesces overlapping focus checks", async () => {
    let poll: (() => void) | null = null;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
      if (delay === vaultStatePollIntervalMs && typeof handler === "function") poll = handler;
      return originalSetInterval(handler, delay, ...args) as unknown as ReturnType<typeof setInterval>;
    });
    const resumed = deferred<PasswordVaultStatus>();
    const vault = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()))
      .mockReturnValueOnce(resumed.promise);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    await waitFor(() => expect(poll).not.toBeNull());

    act(() => poll?.());
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(vault).toHaveBeenCalledTimes(2);
    const held = screen.getByRole("navigation", { name: "Primary", hidden: true });
    expect(held.closest("[inert]")).not.toBeNull();
    expect(held).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Checking that the vault is still unlocked…");

    await act(async () => resumed.resolve(vaultStatus()));
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(vault).toHaveBeenCalledTimes(2);
  });

  it("rechecks an ordinary window focus without concealing the screen", async () => {
    let poll: (() => void) | null = null;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
      if (delay === vaultStatePollIntervalMs && typeof handler === "function") poll = handler;
      return originalSetInterval(handler, delay, ...args) as unknown as ReturnType<typeof setInterval>;
    });
    const focused = deferred<PasswordVaultStatus>();
    const vault = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()))
      .mockReturnValueOnce(focused.promise);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    await waitFor(() => expect(poll).not.toBeNull());

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(vault).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.queryByText(/Checking that the vault is still unlocked/)).toBeNull();

    await act(async () => focused.resolve(vaultStatus()));
  });

  it("keeps an in-progress form mounted while the resumed vault check holds it", async () => {
    window.history.replaceState(null, "", "/settings/machines");
    const resumed = deferred<PasswordVaultStatus>();
    const vault = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()))
      .mockReturnValueOnce(resumed.promise);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    const field = await screen.findByLabelText("settings draft");
    await user.type(field, "keep this input");

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(document.body.querySelector<HTMLInputElement>('input[value="keep this input"]')).not.toBeNull();

    await act(async () => resumed.resolve(vaultStatus()));
    expect(await screen.findByLabelText("settings draft")).toHaveValue("keep this input");
  });

  it("keeps protected UI hidden after a failed resume check until a retry succeeds", async () => {
    let poll: (() => void) | null = null;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
      if (delay === vaultStatePollIntervalMs && typeof handler === "function") poll = handler;
      return originalSetInterval(handler, delay, ...args) as unknown as ReturnType<typeof setInterval>;
    });
    const resumed = deferred<PasswordVaultStatus>();
    const vault = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()))
      .mockReturnValueOnce(resumed.promise)
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    await waitFor(() => expect(poll).not.toBeNull());

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => resumed.reject(new Error("offline")));

    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(screen.getByText(/Protected content remains hidden while sshc retries/)).toBeVisible();

    await act(async () => {
      poll?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
  });

  it("stays hidden when the page comes back again before a retry has succeeded", async () => {
    let poll: (() => void) | null = null;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
      if (delay === vaultStatePollIntervalMs && typeof handler === "function") poll = handler;
      return originalSetInterval(handler, delay, ...args) as unknown as ReturnType<typeof setInterval>;
    });
    const failed = deferred<PasswordVaultStatus>();
    const again = deferred<PasswordVaultStatus>();
    const vault = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()))
      .mockReturnValueOnce(failed.promise)
      .mockReturnValueOnce(again.promise);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    await waitFor(() => expect(poll).not.toBeNull());

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => failed.reject(new Error("offline")));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(vault).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/Protected content remains hidden while sshc retries/)).toBeVisible();
    expect(screen.queryByText("Checking that the vault is still unlocked…")).toBeNull();

    await act(async () => again.resolve(vaultStatus()));
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.queryByText(/Protected content remains hidden while sshc retries/)).toBeNull();
  });

  it("does not wait on resume when the vault has no password, which the engine never locks by itself", async () => {
    let poll: (() => void) | null = null;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) => {
      if (delay === vaultStatePollIntervalMs && typeof handler === "function") poll = handler;
      return originalSetInterval(handler, delay, ...args) as unknown as ReturnType<typeof setInterval>;
    });
    const resumed = deferred<PasswordVaultStatus>();
    const vault = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus({ passwordless: true })))
      .mockReturnValueOnce(resumed.promise);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    await waitFor(() => expect(poll).not.toBeNull());

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(vault).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("navigation", { name: "Primary" }).closest("[inert]")).toBeNull();
    expect(screen.queryByText("Checking that the vault is still unlocked…")).toBeNull();
    await act(async () => resumed.resolve(vaultStatus({ passwordless: true })));
  });

  it("applies a broadcast lock, cleans up its observer, and ignores a late resume response", async () => {
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const resumed = deferred<PasswordVaultStatus>();
    const vault = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(vaultStatus()))
      .mockReturnValueOnce(resumed.promise);
    const view = render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vault}
      />,
    );
    expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    const observer = FakeBroadcastChannel.channels[0];

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    act(() => announceVaultLocked());
    expect(await screen.findByText("existing vault fixture")).toBeInTheDocument();

    await act(async () => resumed.resolve(vaultStatus()));
    expect(screen.getByText("existing vault fixture")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();

    view.unmount();
    expect(observer?.closed).toBe(true);
  });

  describe("ほかのタブでVaultのロックを解除したとき", () => {
    async function renderLocked(vault: () => Promise<PasswordVaultStatus>) {
      vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
      render(
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
          vault={vault}
        />,
      );
      expect(await screen.findByText("existing vault fixture")).toBeInTheDocument();
    }

    it("エンジンに確かめてから、このタブも開く", async () => {
      let unlocked = false;
      await renderLocked(() => Promise.resolve(vaultStatus({ unlocked })));

      unlocked = true;
      act(() => announceVaultUnlocked());

      expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    });

    it("エンジンのVaultがロックされたままなら、知らせだけでは開かない", async () => {
      const vault = vi.fn(() => Promise.resolve(vaultStatus({ unlocked: false })));
      await renderLocked(vault);
      const asked = vault.mock.calls.length;

      await act(async () => announceVaultUnlocked());

      expect(vault.mock.calls.length).toBeGreaterThan(asked);
      expect(screen.getByText("existing vault fixture")).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    });

    it("知らせが届かないブラウザやCLIで解除しても、画面に戻ったときに開く", async () => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      let unlocked = false;
      await renderLocked(() => Promise.resolve(vaultStatus({ unlocked })));

      unlocked = true;
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });

      expect(await screen.findByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    });

    it("このタブで解除したことを、ほかのタブに知らせる", async () => {
      const user = userEvent.setup();
      await renderLocked(() => Promise.resolve(vaultStatus({ unlocked: false })));
      const onUnlocked = vi.fn();
      const stop = observeVaultUnlocked(onUnlocked);

      await user.click(screen.getByRole("button", { name: "unlock fixture" }));

      expect(onUnlocked).toHaveBeenCalledTimes(1);
      stop();
    });
  });

  it("keeps the sidebar compact and moves grouped destinations into Menu", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await screen.findByRole("heading", { name: "sshc" });

    expect(within(screen.getByRole("list", { name: "Start" })).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Home",
      "Connections",
      "SFTP",
    ]);
    expect(screen.getByRole("link", { name: "Menu" })).toHaveAttribute("href", "/menu");
    expect(screen.getByText("Workspaces", { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Terminal" })).toBeNull();

    await user.click(screen.getByRole("link", { name: "Menu" }));
    const menu = await screen.findByRole("region", { name: "Menu" });

    for (const label of [
      "Config",
      "Keys",
      "Known Hosts",
      "Install Key on Server",
      "Ad hoc checks",
      "Account passwords",
      "Key passphrases",
      "OTP",
      "General",
      "Terminal",
      "SFTP",
      "Notifications",
      "Vault",
      "Machines",
      "Open connections",
      "Sync",
      "History",
    ]) {
      expect(within(menu).getByRole("link", { name: `Open ${label}` })).toHaveAttribute("href");
    }
    const maintenance = within(menu).getByRole("region", { name: "Maintenance" });
    expect(within(maintenance).queryByRole("heading", { name: "Maintenance" })).not.toBeNull();
    const settings = within(menu).getByRole("region", { name: "Settings" });
    const machines = within(settings).getByRole("link", { name: "Open Machines" });
    expect(machines).toHaveAttribute("href", "/settings/machines");
    expect(machines.querySelector("[data-icon]")).toHaveAttribute("data-icon", "engine");

    await user.click(machines);
    expect(window.location.pathname).toBe("/settings/machines");
    expect(await screen.findByRole("heading", { name: "Machines" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Machines" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("keeps Menu destination names and page headings consistent in Japanese", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider initial="ja">
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
          vault={() => Promise.resolve(vaultStatus())}
        />
      </LanguageProvider>,
    );

    await screen.findByRole("heading", { name: "sshc" });
    await user.click(screen.getByRole("link", { name: "Menu" }));
    const menu = await screen.findByRole("region", { name: "Menu" });
    const vault = within(menu).getByRole("region", { name: "Vault" });
    expect(within(vault).getByText("Account passwords", { exact: true })).toBeInTheDocument();
    expect(within(vault).getByText("Key passphrases", { exact: true })).toBeInTheDocument();
    expect(within(vault).getByText("OTP", { exact: true })).toBeInTheDocument();

    // 画面の設定のページは Presets、sshc エンジンの設定とすべてのマシンに届く設定のページは Settings に並ぶ。
    const presets = within(menu).getByRole("region", { name: "Presets" });
    for (const label of ["Terminal", "Notifications"]) {
      expect(within(presets).getByText(label, { exact: true })).toBeInTheDocument();
    }
    const settings = within(menu).getByRole("region", { name: "Settings" });
    for (const label of [
      "Sessions",
      "SFTP",
      "Vault",
      "General",
      "Machines",
      "Open connections",
    ]) {
      expect(within(settings).getByText(label, { exact: true })).toBeInTheDocument();
    }
    expect(within(settings).queryByText("Terminal", { exact: true })).toBeNull();

    await user.click(within(settings).getByRole("link", { name: "Machinesを開く" }));
    expect(await screen.findByRole("heading", { name: "Machines" })).toBeInTheDocument();
  });

  it("keeps desktop navigation visible and restores its width", async () => {
    window.localStorage.setItem("sshc.navigation.width", "312");
    const user = userEvent.setup();
    const { container } = render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await screen.findByRole("heading", { name: "sshc" });
    const layout = container.querySelector<HTMLElement>("[style*='--navigation-width']");
    expect(layout?.style.getPropertyValue("--navigation-width")).toBe("312px");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();

    const resize = screen.getByRole("separator", { name: "Resize navigation" });
    resize.focus();
    await user.keyboard("{ArrowRight}");
    expect(layout?.style.getPropertyValue("--navigation-width")).toBe("320px");
    expect(window.localStorage.getItem("sshc.navigation.width")).toBe("320");
    vi.restoreAllMocks();
  });

  it("keeps the inspector open across a section change", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await user.click(await screen.findByRole("link", { name: "Connections" }));
    await screen.findByText("connections panel");

    expect(screen.queryByRole("button", { name: /Display and classification/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "offer inspector" }));
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "Show Display and classification Needs attention" }));

    expect(screen.getByRole("complementary", { name: "Display and classification" })).toHaveTextContent("inspector body");

    await openFromMenu(user, "Keys");
    await user.click(screen.getByRole("link", { name: "Connections" }));
    await user.click(screen.getByRole("button", { name: "offer inspector" }));

    expect(screen.getByRole("complementary", { name: "Display and classification" })).toBeInTheDocument();
  });

  it("Androidの戻る操作では画面遷移より先に一時UIを閉じる", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );
    await user.click(await screen.findByRole("link", { name: "Connections" }));
    await user.click(await screen.findByRole("button", { name: "offer inspector" }));
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "Show Display and classification Needs attention" }));
    expect(screen.getByRole("complementary", { name: "Display and classification" })).toBeInTheDocument();

    const back = new Event("sshc-android-back", { cancelable: true });
    act(() => { window.dispatchEvent(back); });
    expect(back.defaultPrevented).toBe(true);
    expect(screen.queryByRole("complementary", { name: "Display and classification" })).toBeNull();
  });

  it("モバイルInspectorをEscapeで閉じてtoggleへ戻る", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      matches: true,
      media: "(max-width: 1023px)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );
    await user.click(await screen.findByRole("link", { name: "Connections" }));
    await user.click(await screen.findByRole("button", { name: "offer inspector" }));
    const header = document.querySelector("[data-app-header]");
    expect(header).not.toBeNull();
    const toggle = within(header as HTMLElement).getByRole("button", { name: "Show Display and classification Needs attention" });
    await user.click(toggle);

    const inspector = screen.getByRole("complementary", { name: "Display and classification" });
    expect(inspector).toHaveFocus();
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("complementary", { name: "Display and classification" })).toBeNull();
    expect(toggle).toHaveFocus();
  });

  it("leaves the theme to Settings → Appearance, which the Menu links to", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
          vault={() => Promise.resolve(vaultStatus())}
        />
      </ThemeProvider>,
    );

    await user.click(await screen.findByRole("link", { name: "Menu" }));
    const menu = await screen.findByRole("region", { name: "Menu" });
    expect(within(menu).queryByLabelText("Theme")).not.toBeInTheDocument();

    await user.click(within(menu).getByRole("link", { name: "Open Appearance" }));

    expect(window.location.pathname).toBe("/settings/appearance");
    expect(await screen.findByRole("heading", { name: "Appearance" })).toBeInTheDocument();
  });

  it("shows the starting status before session setup completes", () => {
    render(<App bootstrap={() => new Promise(() => undefined)} health={vi.fn()} vault={() => Promise.resolve(vaultStatus())} />);

    expect(screen.getByRole("status")).toHaveTextContent("Starting secure local session…");
  });

  it("shows the authenticated shell after bootstrap and health succeed", async () => {
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
      vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByRole("heading", { name: "sshc" })).toBeInTheDocument();
    expect(document.querySelector("[data-session-status]")).toHaveTextContent("Local session active · 0.1.0");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    for (const label of ["Home", "Connections", "SFTP", "Menu"]) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("href");
    }
    expect(document.body).not.toHaveTextContent(csrfToken);
  });

  it("closes the mobile navigation with Android back", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    const navigation = screen.getByRole("button", { name: "Navigation" });

    await user.click(navigation);
    expect(navigation).toHaveAttribute("aria-expanded", "true");

    const back = new Event("sshc-android-back", { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(true);
    expect(navigation).toHaveAttribute("aria-expanded", "false");
  });

  it("goes Home with Android back from the top of a section, in place of it in the history, and leaves Home to the app", async () => {
    window.history.replaceState(null, "", "/connections");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );
    await waitFor(() => expect(document.querySelector("[data-session-status]")).toHaveTextContent("Local session active"));
    const entries = window.history.length;

    const back = new Event("sshc-android-back", { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(true);
    expect(window.location.pathname).toBe("/");
    expect(window.history.length).toBe(entries);

    // From Home the app leaves (MainActivity sends it to the background), so the page does not take the event.
    const backAtHome = new Event("sshc-android-back", { cancelable: true });
    act(() => {
      window.dispatchEvent(backAtHome);
    });
    expect(backAtHome.defaultPrevented).toBe(false);
  });

  it("renders a direct section URL and links every primary destination", async () => {
    window.history.replaceState(null, "", "/keys");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByText("keys panel")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Menu" })).toHaveAttribute("href", "/menu");
    expect(screen.getByRole("link", { name: "Connections" })).toHaveAttribute("href", "/connections");
  });

  it("keeps the shell visible while a direct section module resolves without loading copy", async () => {
    window.history.replaceState(null, "", "/keys");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByRole("link", { name: "Menu" })).toHaveAttribute("href", "/menu");
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
    expect(await screen.findByText("keys panel")).toBeInTheDocument();
  });

  it("keeps an invalid connection sub-route inside the Connections section for its local recovery", async () => {
    window.history.replaceState(null, "", "/connections/removed-view");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByText("connection location /connections/removed-view"))
      .toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connections" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("renders Settings directly and follows browser history back to it", async () => {
    window.history.replaceState(null, "", "/settings/machines");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByText("settings panel")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/settings/machines");

    act(() => {
      window.history.pushState(null, "", "/history");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByText("history panel")).toBeInTheDocument();

    act(() => {
      window.history.replaceState(null, "", "/settings/machines");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByText("settings panel")).toBeInTheDocument();
  });

  it("keeps Menu in browser history when opening a destination", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/settings/machines");
    const pushed = vi.spyOn(window.history, "pushState");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByText("settings panel")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Menu" }));
    await user.click(await screen.findByRole("link", { name: "Open History" }));
    expect(window.location.pathname).toBe("/history");
    expect(pushed).toHaveBeenLastCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 2 }),
      "",
      "/history",
    );
  });

  it("starts each section at the top of its own scroll surface", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/config");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    const config = await screen.findByText("config panel no target");
    const configScroller = config.parentElement;
    expect(configScroller).not.toBeNull();
    configScroller!.scrollTop = 320;

    await openFromMenu(user, "Keys");

    const keys = await screen.findByText("keys panel");
    const keysScroller = keys.parentElement;
    expect(keysScroller).not.toBeNull();
    expect(keysScroller).not.toBe(configScroller);
    expect(keysScroller).toHaveProperty("scrollTop", 0);
  });

  it("updates the URL for link and programmatic navigation", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await user.click(await screen.findByRole("link", { name: "Connections" }));
    await waitFor(() => expect(window.location.pathname).toBe("/connections/servers"));
    await user.click(screen.getByRole("button", { name: "open routed host" }));
    expect(window.location.pathname).toBe("/connections/servers");
    expect(window.location.search).toBe("?path=config&host=build01&panel=advanced&advanced=directives");
  });

  it("carries generated key identifiers to the next workflow without putting secrets in the URL", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/keys");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "hand key to connection" }));
    expect(await screen.findByText("preferred connection key id_new")).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe("/connections/servers"));
    expect(window.location.search).toBe("");
    await user.click(screen.getByRole("button", { name: "consume connection key" }));
    expect(screen.getByText("preferred connection key none")).toBeInTheDocument();

    await openFromMenu(user, "Keys");
    await user.click(await screen.findByRole("button", { name: "hand key to server" }));
    expect(await screen.findByText("remote keys panel id_new.pub")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/install-key");
    await user.click(screen.getByRole("button", { name: "consume public key" }));
    await openFromMenu(user, "Keys");
    await openFromMenu(user, "Install Key on Server");
    expect(await screen.findByText("remote keys panel no key")).toBeInTheDocument();
  });

  it("passes the complete connection location through and clears it from the section link", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/connections/servers?path=config&host=bastion&panel=basic");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByText("connection location /connections/servers?path=config&host=bastion&panel=basic"))
      .toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "open routed host" }));
    expect(window.location.search).toBe("?path=config&host=build01&panel=advanced&advanced=directives");
    expect(screen.getByText("connection location /connections/servers?path=config&host=build01&panel=advanced&advanced=directives"))
      .toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Connections" }));
    await waitFor(() => expect(window.location.pathname).toBe("/connections/servers"));
    expect(window.location.search).toBe("");
  });

  it("lets the connection editor block and later allow shell navigation", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/connections/servers?path=config&host=bastion&panel=basic");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "block connection navigation" }));
    await user.click(screen.getByRole("link", { name: "Menu" }));
    expect(window.location.pathname).toBe("/connections/servers");
    expect(screen.getByText("connections panel")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "allow connection navigation" }));
    await openFromMenu(user, "Keys");
    expect(window.location.pathname).toBe("/keys");
    expect(screen.getByText("keys panel")).toBeInTheDocument();
  });

  it("follows the real pathname on popstate", async () => {
    window.history.replaceState(null, "", "/keys");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );
    expect(await screen.findByText("keys panel")).toBeInTheDocument();

    act(() => {
      window.history.pushState({ section: "Connections" }, "", "/history");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { section: "Connections" } }));
    });

    expect(screen.getByText("history panel")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/history");
  });

  it("keeps a requested section while the vault is locked", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/connections");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockResolvedValue(vaultStatus({ unlocked: false }))}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "unlock fixture" }));

    expect(await screen.findByText("connections panel")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/connections/servers");
  });

  it("installs the command palette shortcut before vault unlock and enables it with the ready UI", async () => {
    const addEventListener = vi.spyOn(document, "addEventListener");
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockResolvedValue(vaultStatus({ unlocked: false }))}
      />,
    );

    await screen.findByText("existing vault fixture");
    expect(addEventListener).toHaveBeenCalledWith("keydown", expect.any(Function), true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
    });
    expect(screen.queryByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "unlock fixture" }));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
    });

    expect(screen.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" })).toBeVisible();
  });

  it("shows and dismisses the version pair after an automatic vault migration", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockResolvedValue(vaultStatus({ unlocked: false }))}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "migrate fixture" }));
    expect(await screen.findByText(
      "The vault was safely migrated from version 4 to 5.",
    )).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss migration notice" }));
    expect(screen.queryByText("The vault was safely migrated from version 4 to 5.")).not.toBeInTheDocument();
  });

  it("remembers that a newly opened vault exists when it is locked again", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockResolvedValue(vaultStatus({ exists: false, unlocked: false }))}
      />,
    );

    expect(await screen.findByText("new vault fixture")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "unlock fixture" }));
    await openFromMenu(user, "Account passwords");
    await user.click(await screen.findByRole("button", { name: "lock fixture" }));

    expect(screen.getByText("existing vault fixture")).toBeInTheDocument();
  });

  // ロック画面でロックを解除するのは、クライアントの Vault である。
  it("speaks of the client's vault on the lock screen while a remote session stays chosen", async () => {
    render(
      <LanguageProvider initial="en">
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
          vault={vi.fn().mockResolvedValue(vaultStatus({ unlocked: false }))}
        />
      </LanguageProvider>,
    );
    expect(await screen.findByText("existing vault fixture")).toBeInTheDocument();

    act(() => showRunTargetForTests("bastion"));

    expect(screen.getByText("The client uses the vault without a password.")).toBeInTheDocument();
  });

  it.each(["/missing", "/settings"])("keeps unknown URL %s and links back to Home", async (path) => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", path);
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Page not found", level: 2 })).toBeInTheDocument();
    expect(window.location.pathname).toBe(path);
    const home = screen.getByRole("link", { name: "Go to Home" });
    expect(home).toHaveAttribute("href", "/");

    await user.click(home);
    expect(window.location.pathname).toBe("/");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });

  it("translates the unknown-route recovery", async () => {
    window.history.replaceState(null, "", "/missing");
    render(
      <LanguageProvider initial="ja">
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
          vault={() => Promise.resolve(vaultStatus())}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByRole("heading", { name: "ページが見つかりません", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ホームへ移動" })).toHaveAttribute("href", "/");
  });

  it("switches to the keys panel", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
      vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await openFromMenu(user, "Keys");

    expect(screen.getByText("keys panel")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("keeps a non-secret connection draft across a prerequisite detour", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await user.click(await screen.findByRole("link", { name: "Connections" }));
    await user.click(screen.getByRole("button", { name: "open key prerequisite" }));

    expect(screen.getByText("keys panel")).toBeInTheDocument();
    expect(screen.getByText("Connection setup for lab-node is paused.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Return to connection setup" }));

    expect(screen.getByText("draft lab-node")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
  });

  it("switches to the known hosts and ad hoc checks panels", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
      vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await openFromMenu(user, "Known Hosts");
    expect(await screen.findByText("known hosts panel")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);

    await openFromMenu(user, "Ad hoc checks");
    expect(await screen.findByText("diagnostics panel")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("switches to the remote keys panel", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
      vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await openFromMenu(user, "Install Key on Server");

    expect(screen.getByText(/remote keys panel/)).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("switches to the history panel", async () => {
    const user = userEvent.setup();
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
      vault={() => Promise.resolve(vaultStatus())}
      />,
    );

    await openFromMenu(user, "History");

    expect(screen.getByText("history panel")).toBeInTheDocument();
  });

  it("shows a recovery action when bootstrap fails", async () => {
    render(<App bootstrap={vi.fn().mockRejectedValue(new Error("rejected"))} health={vi.fn()} vault={() => Promise.resolve(vaultStatus())} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
    "Secure local session could not be started. Run sshc in a terminal to enrol this browser again.",
    );
  });

  it("shows a centered session-ended recovery screen when startup renewal says the session expired", async () => {
    render(<App bootstrap={vi.fn().mockRejectedValue(new Error("session_expired"))} health={vi.fn()} vault={() => Promise.resolve(vaultStatus())} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Run sshc in a terminal once to sign in again.");
    expect(alert.closest("main")).toHaveClass("min-h-screen", "items-center", "justify-center");
    expect(screen.getByRole("button", { name: "Reload session" })).toBeVisible();
  });

  it("keeps a startup API 401 on the centered session-ended screen", async () => {
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockRejectedValue(new ApiError("invalid_session", 401, null))}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Run sshc in a terminal once to sign in again.");
    expect(screen.queryByText("Secure local session could not be started")).toBeNull();
  });

  it("sends nobody in the Android app to a command line when the session has ended", async () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockRejectedValue(new ApiError("invalid_session", 401, null))}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("The sign-in is no longer valid. Reopen the app.");
    expect(screen.queryByText("$ sshc")).toBeNull();
  });

  it("Androidのアプリで、ロック画面のあいだは「戻る」をAndroidに任せ、解除するとページが受け取る", async () => {
    const user = userEvent.setup();
    const bridge = fakeAndroidBridge();
    vi.stubGlobal("sshcAndroid", bridge);
    window.history.replaceState(null, "", "/keys");
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={vi.fn().mockResolvedValue(vaultStatus({ unlocked: false }))}
      />,
    );

    expect(await screen.findByText("existing vault fixture")).toBeInTheDocument();
    expect(bridge.setBackTakenByPage).toHaveBeenLastCalledWith(false);

    await user.click(screen.getByRole("button", { name: "unlock fixture" }));

    expect(await screen.findByText("keys panel")).toBeInTheDocument();
    expect(bridge.setBackTakenByPage).toHaveBeenLastCalledWith(true);
  });

  it("replaces the ready shell with the session-ended screen after an API reports invalid_session", async () => {
    render(
      <App
        bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
        health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
      />,
    );
    await screen.findByRole("status", { name: "" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: "invalid_session", message: "request rejected" }),
      { status: 401, headers: { "Content-Type": "application/problem+json" } },
    )));

    await act(async () => {
      await expect(apiClient.read("/api/v1/example")).rejects.toMatchObject({ code: "invalid_session" });
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Run sshc in a terminal once to sign in again.");
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
  });

  it("uses a shared bootstrap exchange once when StrictMode re-runs effects", async () => {
    const exchange = vi.fn().mockResolvedValue({ csrfToken });
    const sessionPromise = exchange();
    const health = vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" });

    render(
      <StrictMode>
        <App bootstrap={() => sessionPromise} health={health} vault={() => Promise.resolve(vaultStatus())} />
      </StrictMode>,
    );

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Local session active · 0.1.0"));
    expect(exchange).toHaveBeenCalledTimes(1);
    expect(health).toHaveBeenCalledTimes(1);
  });
  it("renders every panel inside the language provider", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider initial="ja">
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(ja["shell.active"].replace("{version}", "0.1.0"));
    await user.click(screen.getByRole("link", { name: ja["section.menu"] }));
    const menu = await screen.findByRole("region", { name: ja["section.menu"] });
    await user.click(within(menu).getByRole("link", { name: `${ja["section.keys"]}を開く` }));
    expect(screen.getByText("keys panel")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: ja["shell.primaryNavigation"] })).toBeInTheDocument();
  });

  it("switches language from the Menu display settings", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider initial="en">
        <App
          bootstrap={vi.fn().mockResolvedValue({ csrfToken })}
          health={vi.fn().mockResolvedValue({ status: "ok", version: "0.1.0" })}
        vault={() => Promise.resolve(vaultStatus())}
        />
      </LanguageProvider>,
    );

    await user.click(await screen.findByRole("link", { name: "Menu" }));
    const menu = await screen.findByRole("region", { name: "Menu" });
    const groups = within(menu).getAllByRole("heading", { level: 3 });
    expect(groups.at(-2)).toHaveTextContent("Others");
    expect(groups.at(-1)).toHaveTextContent("Preferences");
    await user.selectOptions(within(menu).getByLabelText("Language"), "ja");

    expect(window.location.pathname).toBe("/menu");
    expect(screen.getByRole("region", { name: ja["section.menu"] })).toBeInTheDocument();
  });
});
