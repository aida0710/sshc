import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Overview } from "../api/config";
import type { SyncStatus } from "../api/sync";
import { formatDateTime } from "../ui/format";
import { UndoneDeletionsContext } from "../undo/deletionUndoContext";
import { OverviewPanel } from "./OverviewPanel";

const overview = {
  entry: { absolute: "/Users/test/.ssh/config", path: "config" },
  files: [],
  hosts: [
    {
      identity: { path: "connections/work.conf", alias: "database" },
      file: { absolute: "/Users/test/.ssh/connections/work.conf", path: "connections/work.conf" },
      line: 1,
      patterns: ["database"],
      editable: true,
      group: "work",
      hostName: "db.example.com",
      user: "deploy",
      port: "2202",
    },
    {
      identity: { path: "config", alias: "bastion" },
      file: { absolute: "/Users/test/.ssh/config", path: "config" },
      line: 4,
      patterns: ["bastion"],
      editable: true,
      hostName: "203.0.113.10",
      user: "ops",
      port: "22",
    },
    {
      identity: { path: "config", alias: "" },
      file: { absolute: "/Users/test/.ssh/config", path: "config" },
      line: 9,
      patterns: ["*.internal"],
      editable: true,
    },
  ],
  groups: [
    { name: "work", directory: "connections/work", keyDirectory: "keys/work", memberCount: 1, directoryPresent: true },
  ],
  metadata: {
    schemaVersion: 10, presets: [{ id: "default" }],
    hosts: [
      { identity: { path: "connections/work.conf", alias: "database" }, tags: ["production"] },
    ],
  },
  diagnostics: [{ severity: "warning", code: "duplicate_alias" }],
  notices: [],
  pending: [],
} as Overview;

const sync = {
  configured: true,
  locked: false,
  endpoint: "https://example.invalid",
  bucket: "sshc",
  synced: true,
  direction: "both",
  lastSyncedAt: "2026-08-08T00:00:00Z",
  fileCount: 3,
} as SyncStatus;

describe("OverviewPanel", () => {
  it("offers the ways to start instead of an empty list while there is no connection", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onAddConnection = vi.fn();
    const onOpenLocalShell = vi.fn();
    render(
      <OverviewPanel onConnect={vi.fn()}
       runTarget={null}
        onAddConnection={onAddConnection}
        onOpenLocalShell={onOpenLocalShell}
        loadOverview={vi.fn().mockResolvedValue({ ...overview, hosts: [{ ...overview.hosts[0], identity: { ...overview.hosts[0]!.identity, alias: "" } }], groups: [], diagnostics: [], notices: [], pending: [] })}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onNavigate={onNavigate}
        onNavigateLocation={vi.fn()}
      />,
    );

    await screen.findByRole("heading", { name: "Get started" });
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Manage connections" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sync" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Add connection/ }));
    expect(onAddConnection).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: /^Open SSH Config/ }));
    expect(onNavigate).toHaveBeenLastCalledWith("Config");
    await user.click(screen.getByRole("button", { name: /^Receive by sync/ }));
    expect(onNavigate).toHaveBeenLastCalledWith("Sync");
    await user.click(screen.getByRole("button", { name: "Open a local shell" }));
    expect(onOpenLocalShell).toHaveBeenCalledOnce();
  });

  it("lists a connection again when its deletion is undone here, and keeps what was typed to search", async () => {
    const user = userEvent.setup();
    const withoutBastion = { ...overview, hosts: overview.hosts.filter((host) => host.identity.alias !== "bastion") };
    const loaders = {
      loadOverview: vi.fn().mockResolvedValueOnce(withoutBastion).mockResolvedValue(overview),
      loadSync: vi.fn().mockResolvedValue(sync),
      loadRecent: vi.fn().mockResolvedValue({ connections: [] }),
    };
    const home = (undoneDeletions: number) => (
      <UndoneDeletionsContext.Provider value={undoneDeletions}>
        <OverviewPanel onConnect={vi.fn()} runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()} onNavigate={vi.fn()} onNavigateLocation={vi.fn()} {...loaders} />
      </UndoneDeletionsContext.Provider>
    );
    const { rerender } = render(home(0));
    await user.type(await screen.findByRole("searchbox", { name: "Search connections" }), "bastion");
    expect(screen.queryByRole("button", { name: "Actions for bastion" })).not.toBeInTheDocument();

    rerender(home(1));
    expect(await screen.findByRole("button", { name: "Actions for bastion" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search connections" })).toHaveValue("bastion");
  });

  it("says nothing about sync until its status has been asked for", async () => {
    let answerSync: (status: SyncStatus) => void = () => {};
    render(
      <OverviewPanel onConnect={vi.fn()}
       runTarget={null}
        onAddConnection={vi.fn()}
        onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue(overview)}
        loadSync={vi.fn().mockImplementation(() => new Promise((resolve) => { answerSync = resolve; }))}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );
    expect(screen.queryByText("Sync status is unavailable.")).not.toBeInTheDocument();
    answerSync(sync);
    await screen.findByRole("region", { name: "Sync" });
    expect(screen.queryByText("Sync status is unavailable.")).not.toBeInTheDocument();
  });

  // リモートセッションを替えると、Home は前のエンジンで読んだ同期の状態を持ったまま、替えた先を読み直す。
  it("does not keep saying the sync status of the engine before when the chosen one's cannot be read", async () => {
    const props = {
      onConnect: vi.fn(), onAddConnection: vi.fn(), onOpenLocalShell: vi.fn(), onNavigate: vi.fn(), onNavigateLocation: vi.fn(),
      loadOverview: vi.fn().mockResolvedValue(overview), loadRecent: vi.fn().mockResolvedValue({ connections: [] }),
    };
    const { rerender } = render(<OverviewPanel {...props} runTarget={null} loadSync={vi.fn().mockResolvedValue({ ...sync, configured: false })} />);
    await screen.findByText("Remote sync is not configured.");

    rerender(<OverviewPanel {...props} runTarget="r100" loadSync={vi.fn().mockRejectedValue(new Error("remote_engine_unreachable"))} />);
    await screen.findByText("Sync status is unavailable.");
    expect(screen.queryByText("Remote sync is not configured.")).not.toBeInTheDocument();
  });

  it("puts the connection browser first and preserves attention and sync actions", async () => {
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue(overview)}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={vi.fn()}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    const browser = await screen.findByRole("region", { name: "Quick connect" });
    await within(browser).findByRole("searchbox", { name: "Search connections" });
    expect(screen.getByRole("heading", { name: "Home" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Quick connect" })).not.toBeInTheDocument();
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(browser.compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(within(attention).getByRole("button", { name: "Open SSH Config" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Open sync" })).toBeEnabled();
  });

  it("puts recent connections first, searches groups and launches only from the explicit action", async () => {
    const launch = vi.fn().mockResolvedValue(undefined);
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue(overview)}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({
          connections: [{
            alias: "database",
            hostName: "old-db.example.com",
            user: "previous-user",
            port: "22",
            lastConnectedAt: "2026-08-24T15:30:00Z",
          }],
        })}
        onConnect={launch}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    const database = await screen.findByText("database");
    const cards = within(screen.getByRole("list", { name: "Available connections" })).getAllByRole("listitem");
    expect(database).toBeInTheDocument();
    expect(screen.getByText("bastion")).toBeInTheDocument();
    expect(screen.queryByText(/\*\.internal/)).toBeNull();
    expect(launch).not.toHaveBeenCalled();
    expect(cards[0]).toHaveTextContent("database");

    await userEvent.type(screen.getByRole("searchbox", { name: "Search connections" }), "production");
    expect(screen.getByText("database")).toBeInTheDocument();
    expect(screen.queryByText("bastion")).toBeNull();

    const card = screen.getByText("database").closest("li");
    expect(card).not.toBeNull();
    await userEvent.click(within(card as HTMLElement).getByRole("button", { name: "Actions for database" }));
    expect(launch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("menuitem", { name: "Connect" }));
    await waitFor(() => expect(launch).toHaveBeenCalledWith("database"));
  });

  it("opens once from the focused card and lets another open after the pending state", async () => {
    let finish!: () => void;
    const launch = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue(overview)}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={launch}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    const card = await screen.findByRole("button", { name: /^Connect to database\./ });
    card.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Opening database…" })).toBeDisabled();
    const another = screen.getByRole("button", { name: /^Connect to bastion\./ });
    await userEvent.click(another);
    expect(launch).toHaveBeenCalledExactlyOnceWith("database");

    await act(async () => finish());
    expect(another).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Opening database…" })).not.toBeInTheDocument();
  });

  it("opens the exact connection settings URL without launching", async () => {
    const launch = vi.fn();
    const navigateLocation = vi.fn();
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue(overview)}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={launch}
        onNavigate={vi.fn()}
        onNavigateLocation={navigateLocation}
      />,
    );

    const database = await screen.findByText("database");
    const card = database.closest("li");
    expect(card).not.toBeNull();
    await userEvent.click(within(card as HTMLElement).getByRole("button", { name: "Actions for database" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Open connection settings" }));

    expect(navigateLocation).toHaveBeenCalledWith(
      "/connections/servers?path=connections%2Fwork.conf&host=database&panel=basic",
    );
    expect(launch).not.toHaveBeenCalled();
  });

  it("routes configuration warnings to Config instead of an empty diagnostics form", async () => {
    const navigate = vi.fn();
    const loadOverview = vi.fn().mockResolvedValue(overview);
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={loadOverview}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={vi.fn()}
        onNavigate={navigate}
        onNavigateLocation={vi.fn()}
      />,
    );

    await screen.findByText("database");
    await userEvent.click(screen.getByRole("button", { name: "Open SSH Config" }));
    expect(navigate).toHaveBeenCalledWith("Config");
    expect(loadOverview).toHaveBeenCalledTimes(1);
  });

  it("counts a line OpenSSH cannot read as a problem to fix in SSH Config", async () => {
    const navigate = vi.fn();
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue({
          ...overview,
          diagnostics: [{ severity: "warning", code: "unknown_directive", path: "config", line: 5, detail: "HostNmae" }],
        })}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={vi.fn()}
        onNavigate={navigate}
        onNavigateLocation={vi.fn()}
      />,
    );

    const attention = await screen.findByRole("region", { name: "Needs attention" });
    expect(attention).toHaveTextContent("The SSH configuration files have 1 problem(s).");
    await userEvent.click(within(attention).getByRole("button", { name: "Open SSH Config" }));
    expect(navigate).toHaveBeenCalledWith("Config");
  });

  it("does not ask for attention for a Host * that only explains how connections get their values", async () => {
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue({
          ...overview,
          diagnostics: [],
          notices: [
            { code: "unnamed_host_block", path: "config", line: 26, detail: "Host *" },
            { code: "wildcard_shadow", path: "config", line: 26, detail: "Host *" },
          ],
        })}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={vi.fn()}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    await screen.findByText("database");
    expect(screen.queryByRole("region", { name: "Needs attention" })).not.toBeInTheDocument();
  });

  it("says what needs fixing and sends a group folder notice to Connections, with the button under the words", async () => {
    const navigate = vi.fn();
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue({
          ...overview,
          diagnostics: [],
          notices: [{ code: "group_directory_leftover", path: "connections/old" }],
        })}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={vi.fn()}
        onNavigate={navigate}
        onNavigateLocation={vi.fn()}
      />,
    );

    const attention = await screen.findByRole("region", { name: "Needs attention" });
    expect(attention).toHaveTextContent("1 notice(s) about connections or group folders need fixing.");
    expect(within(attention).queryByRole("button", { name: "Open SSH Config" })).not.toBeInTheDocument();
    const words = within(attention).getByText("1 notice(s) about connections or group folders need fixing.");
    const button = within(attention).getByRole("button", { name: "Open Connections" });
    expect(words.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    await userEvent.click(button);
    expect(navigate).toHaveBeenCalledWith("Connections");
  });

  it("reads the SSH configuration again when asked after it could not be read", async () => {
    const loadOverview = vi.fn()
      .mockRejectedValueOnce(new Error("config_failed"))
      .mockResolvedValue({ ...overview, diagnostics: [] });
    render(
      <OverviewPanel onConnect={vi.fn()} runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={loadOverview}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("The SSH configuration could not be read.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("database");
    expect(loadOverview).toHaveBeenCalledTimes(2);
  });

  it("says connection history could not be read instead of showing none", async () => {
    render(
      <OverviewPanel onConnect={vi.fn()} runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue({ ...overview, diagnostics: [] })}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockRejectedValue(new Error("history_failed"))}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    expect(await screen.findByText("Connection history could not be read.")).toBeInTheDocument();
    expect(screen.getByText("database")).toBeInTheDocument();
  });

  it("keeps sync accessible without showing an empty attention section", async () => {
    const navigate = vi.fn();
    render(
      <OverviewPanel onConnect={vi.fn()} runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue({ ...overview, diagnostics: [] })}
        loadSync={vi.fn().mockResolvedValue({ ...sync, configured: false })}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onNavigate={navigate}
        onNavigateLocation={vi.fn()}
      />,
    );
    await screen.findByText("database");
    expect(screen.queryByRole("region", { name: "Needs attention" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open sync" }));
    expect(navigate).toHaveBeenCalledWith("Sync");
  });

  it("routes an interrupted write to History without showing a configuration action", async () => {
    const navigate = vi.fn();
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue({
          ...overview,
          diagnostics: [],
          pending: [{
            id: "tx-pending",
            operation: "config.save",
            status: "interrupted",
            startedAt: "2026-08-10T00:00:00Z",
            committed: 0,
            paths: ["config"],
            canComplete: false,
          }],
        })}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({ connections: [] })}
        onConnect={vi.fn()}
        onNavigate={navigate}
        onNavigateLocation={vi.fn()}
      />,
    );

    await screen.findByText("database");
    expect(screen.queryByRole("button", { name: "Open SSH Config" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Recover changes" }));
    expect(navigate).toHaveBeenCalledWith("History");
  });

  it("shows current targets for recent connections and reconnects from the action menu", async () => {
    const launch = vi.fn().mockResolvedValue(undefined);
    render(
      <OverviewPanel runTarget={null} onAddConnection={vi.fn()} onOpenLocalShell={vi.fn()}
        loadOverview={vi.fn().mockResolvedValue(overview)}
        loadSync={vi.fn().mockResolvedValue(sync)}
        loadRecent={vi.fn().mockResolvedValue({
          connections: [{
            alias: "database",
            hostName: "old-db.example.com",
            user: "previous-user",
            port: "22",
            lastConnectedAt: "2026-08-24T15:30:00Z",
          }],
        })}
        onConnect={launch}
        onNavigate={vi.fn()}
        onNavigateLocation={vi.fn()}
      />,
    );

    const launcher = await screen.findByRole("list", { name: "Available connections" });
    const card = within(launcher).getByText("database").closest("li");
    expect(card).not.toBeNull();
    expect(within(card as HTMLElement).getByText("deploy@db.example.com:2202")).toBeInTheDocument();
    expect(card).toHaveTextContent("work");
    // The card shows the time as a badge; its name and its tooltip say what the time is.
    const lastConnected = within(card as HTMLElement).getByLabelText(`Last connected ${formatDateTime("2026-08-24T15:30:00Z", "en")}`);
    expect(lastConnected).toHaveAttribute("title", `Last connected ${formatDateTime("2026-08-24T15:30:00Z", "en")}`);
    expect(lastConnected).toHaveTextContent(formatDateTime("2026-08-24T15:30:00Z", "en"));
    await userEvent.click(within(card as HTMLElement).getByRole("button", { name: "Actions for database" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Connect" }));
    await waitFor(() => expect(launch).toHaveBeenCalledWith("database"));
  });

});
