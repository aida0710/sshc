import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionsPage } from "./ConnectionsPage";
import { ApiError } from "../api/client";
import { configApi } from "../api/config";
import { dragMimeType, type DragPayload } from "./dragdrop";
import { credentialsApi } from "../api/credentials";
import { terminalSessionsApi } from "../api/terminalSessions";
import { vaultApi } from "../api/vault";
import { keysApi } from "../keys/api";
import { recentConnectionsApi } from "../api/recentConnections";
import { maxAliasLength } from "../rules/generated";
import { vaultStatus } from "../testing/vaultStatus";
import { ToastProvider } from "../ui/ToastProvider";
import { WithDeletionUndo } from "../testing/deletionUndo";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { resetMouseDesktopForTests, showPhoneLayout } from "../testing/mouseDesktop";
import { withRoute } from "../testing/withRoute";

vi.mock("../api/config", async () => {
  const actual = await vi.importActual<typeof import("../api/config")>("../api/config");
  return {
    ...actual,
    configApi: {
      overview: vi.fn(), host: vi.fn(), file: vi.fn(), preview: vi.fn(), save: vi.fn(), renameGroup: vi.fn(),
      createConnection: vi.fn(), updateConnection: vi.fn(), deleteGroup: vi.fn(), undoChange: vi.fn(),
    },
  };
});

vi.mock("../api/terminalSessions", () => ({
  terminalSessionsApi: {
    terminalSessions: vi.fn(), openTerminalSession: vi.fn(), terminalStreamTicket: vi.fn(),
    reconnectTerminalSession: vi.fn(), stopTerminalReconnect: vi.fn(), closeTerminalSessionWithUndo: vi.fn(), setTerminalSessionTitle: vi.fn(),
  },
}));

vi.mock("../api/vault", () => ({
  vaultApi: { passwordVault: vi.fn(), passwordEligibility: vi.fn(), initialiseVault: vi.fn(), unlockVault: vi.fn() },
}));

vi.mock("../api/recentConnections", () => ({
  recentConnectionsApi: { recentConnections: vi.fn() },
}));

vi.mock("../api/credentials", () => ({
  credentialsApi: { credentials: vi.fn() },
}));

vi.mock("../keys/api", async () => {
  const actual = await vi.importActual<typeof import("../keys/api")>("../keys/api");
  return { ...actual, keysApi: { inventory: vi.fn() } };
});

const overview = {
  entry: { path: "config", absolute: "/home/tester/.ssh/config" },
  files: [{ file: { path: "config", absolute: "/home/tester/.ssh/config" }, editable: true, loads: 1 }],
  hosts: [{
    identity: { path: "config", alias: "bastion" },
    file: { path: "config", absolute: "/home/tester/.ssh/config" },
    line: 1, patterns: ["bastion"], editable: true,
  }],
  metadata: { schemaVersion: 10, presets: [{ id: "default" }] },
  groups: [],
  diagnostics: [],
  notices: [],
};

const detail = {
  form: {
    entry: overview.hosts[0],
    fields: [{ line: 2, keyword: "Port", values: ["22"], category: "basic", editable: true }],
    raw: "Host bastion\n\tPort 22\n",
  },
  metadata: { identity: { path: "config", alias: "bastion" } },
  effective: { alias: "bastion", entries: [] },
  file: {
    file: { path: "config", absolute: "/home/tester/.ssh/config" },
    contents: "Host bastion\n\tPort 22\n", digest: "digest", editable: true, exists: true,
  },
};

// 新しい接続の欄は URL で開くので、それを開くテストは、アプリと同じ URL と履歴につないで描く。
const RoutedConnectionsPage = withRoute(ConnectionsPage);

const terminalSessionProps = {
  onOpenSSHSession: vi.fn(async () => undefined),
  onOpenSSHSessions: vi.fn(async () => undefined),
  sessionsLeft: null,
};

beforeEach(() => {
  window.history.replaceState(null, "", "/connections/servers");
  vi.clearAllMocks();
  vi.mocked(configApi.overview).mockResolvedValue(overview);
  vi.mocked(configApi.host).mockResolvedValue(detail as never);
  vi.mocked(recentConnectionsApi.recentConnections).mockResolvedValue({ connections: [] });
  vi.mocked(terminalSessionsApi.terminalSessions).mockResolvedValue({ sessions: [], maxSessions: 50 });
  vi.mocked(terminalSessionsApi.closeTerminalSessionWithUndo).mockResolvedValue({ sessions: [], maxSessions: 50 });
  vi.mocked(terminalSessionsApi.openTerminalSession).mockResolvedValue({
    session: { id: "session-1", kind: "ssh", alias: "bastion", title: "bastion", startedAt: "2026-08-13T09:00:00Z", state: "connected", problem: "" },
    streamTicket: "one-time",
  } as never);
  vi.mocked(vaultApi.passwordVault).mockResolvedValue(vaultStatus());
  vi.mocked(credentialsApi.credentials).mockResolvedValue({ credentials: [] } as never);
  vi.mocked(vaultApi.passwordEligibility).mockResolvedValue({
    alias: "bastion", storable: true, blockers: [], warnings: [],
  });
  vi.mocked(keysApi.inventory).mockResolvedValue({
    items: [], unreadable: [], agentDelegations: [], unresolvedReferences: [], agentAvailable: false, agentIdentities: [],
  });
});

// chooseConnectionAction は、開いている接続先の見出しの「…」から操作を選ぶ。
async function chooseConnectionAction(user: ReturnType<typeof userEvent.setup>, alias: string, action: string) {
  const header = await screen.findByRole("region", { name: alias });
  await user.click(within(header).getByRole("button", { name: "Actions for this connection" }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

describe("ConnectionsPage", () => {
  describe("acting on several chosen connections", () => {
    const twoInConfig = {
      ...overview,
      hosts: [
        ...overview.hosts,
        { identity: { path: "config", alias: "edge" }, file: { path: "config", absolute: "/home/tester/.ssh/config" }, line: 4, patterns: ["edge"], editable: true },
      ],
      groups: [{ name: "work", directory: "connections/work", keyDirectory: "keys/work", memberCount: 0, directoryPresent: true }],
    };
    const configContents = "Host bastion\n\tPort 22\n\nHost edge\n";

    async function chooseBoth() {
      const user = userEvent.setup();
      vi.mocked(configApi.overview).mockResolvedValue(twoInConfig);
      vi.mocked(configApi.file).mockResolvedValue({ ...detail.file, contents: configContents });
      render(<ToastProvider><ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} onNavigateLocation={vi.fn()} /></ToastProvider>);
      await user.click(await screen.findByRole("button", { name: "bastion" }));
      fireEvent.click(screen.getByRole("button", { name: "edge" }), { ctrlKey: true });
      const bar = await screen.findByRole("toolbar", { name: "2 selected" });
      return { user, bar };
    }

    it("sends both connections and their shared file once, and keeps them chosen when the save is refused", async () => {
      vi.mocked(configApi.save).mockRejectedValue(new ApiError("conflict", 409, { code: "conflict", message: "changed on disk" }));
      const { user, bar } = await chooseBoth();
      await user.click(within(bar).getByRole("button", { name: "Move to group…" }));
      await user.click(within(screen.getByRole("dialog", { name: "Move 2 connections" })).getByRole("button", { name: "work" }));

      await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
        kind: "move_hosts",
        hosts: [{ path: "config", alias: "bastion" }, { path: "config", alias: "edge" }],
        bases: [{ path: "config", base: configContents }],
        destinationGroup: "work",
      }));
      expect(configApi.file).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("toolbar", { name: "2 selected" })).toBeInTheDocument();
      // ダイアログは開いたまま、断られた理由をその中に出す。背面に出すとダイアログに隠れる。
      const dialog = screen.getByRole("dialog", { name: "Move 2 connections" });
      expect(await within(dialog).findByRole("alert")).not.toBeEmptyDOMElement();
      expect(within(dialog).getByRole("button", { name: "work" })).toBeEnabled();
    });

    it("lets the choice go once the move is saved", async () => {
      vi.mocked(configApi.save).mockResolvedValue({ transactionId: "t1", written: ["config"], preview: { operation: "config.move_hosts", diffs: [] } });
      const { user, bar } = await chooseBoth();
      await user.click(within(bar).getByRole("button", { name: "Move to group…" }));
      await user.click(within(screen.getByRole("dialog", { name: "Move 2 connections" })).getByRole("button", { name: "work" }));
      await waitFor(() => expect(screen.queryByRole("toolbar", { name: "2 selected" })).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog", { name: "Move 2 connections" })).not.toBeInTheDocument();
      expect(await screen.findByText("Moved 2 connections to work.")).toBeInTheDocument();
    });

    it("keeps the move dialog open and marks the chosen group while the move is saved", async () => {
      let finish: () => void = () => undefined;
      vi.mocked(configApi.save).mockImplementation(() => new Promise((resolve) => {
        finish = () => resolve({ transactionId: "t1", written: ["config"], preview: { operation: "config.move_hosts", diffs: [] } });
      }));
      const { user, bar } = await chooseBoth();
      await user.click(within(bar).getByRole("button", { name: "Move to group…" }));
      const dialog = screen.getByRole("dialog", { name: "Move 2 connections" });
      await user.click(within(dialog).getByRole("button", { name: "work" }));

      // 押した行は、グループ名を残したまま、右の端に回る印と「Moving…」を添える。
      await waitFor(() => expect(within(dialog).getByRole("button", { name: "work Moving…" })).toHaveAttribute("aria-busy", "true"));
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
      finish();
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Move 2 connections" })).not.toBeInTheDocument());
    });
  });

  describe("connecting to several connections at once", () => {
    const twoInConfig = {
      ...overview,
      hosts: [
        ...overview.hosts,
        { identity: { path: "config", alias: "edge" }, file: { path: "config", absolute: "/home/tester/.ssh/config" }, line: 4, patterns: ["edge"], editable: true },
      ],
    };

    async function chooseEdgeThenBastion(sessionsLeft: number | null) {
      const user = userEvent.setup();
      const onOpenSSHSessions = vi.fn(async () => undefined);
      vi.mocked(configApi.overview).mockResolvedValue(twoInConfig);
      render(<ToastProvider><ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onOpenSSHSessions={onOpenSSHSessions} sessionsLeft={sessionsLeft} onInspector={() => undefined} onNavigateLocation={vi.fn()} /></ToastProvider>);
      await user.click(await screen.findByRole("button", { name: "edge" }));
      fireEvent.click(screen.getByRole("button", { name: "bastion" }), { ctrlKey: true });
      const bar = await screen.findByRole("toolbar", { name: "2 selected" });
      return { user, bar, onOpenSSHSessions };
    }

    it("opens the chosen connections in the order the list shows them, not the order they were chosen", async () => {
      const { user, bar, onOpenSSHSessions } = await chooseEdgeThenBastion(null);
      await user.click(within(bar).getByRole("button", { name: "Connect all" }));
      expect(onOpenSSHSessions).toHaveBeenCalledExactlyOnceWith(["bastion", "edge"]);
    });

    it("does not offer to open more sessions than the engine has room for, and says how many it has", async () => {
      const { bar, onOpenSSHSessions } = await chooseEdgeThenBastion(1);
      const connectAll = within(bar).getByRole("button", { name: "Connect all" });
      expect(connectAll).toBeDisabled();
      expect(connectAll).toHaveAttribute("title", "Sessions that can still be opened: 1.");
      expect(onOpenSSHSessions).not.toHaveBeenCalled();
    });
  });

  describe("groups as folders", () => {
    const group = (name: string) => ({ name, directory: `connections/${name}`, keyDirectory: `keys/${name}`, memberCount: 0, directoryPresent: true });
    const lab = { path: "connections/lab/10-gpu.conf", absolute: "/home/tester/.ssh/connections/lab/10-gpu.conf" };
    const threeGroups = {
      ...overview,
      hosts: [
        ...overview.hosts,
        { identity: { path: lab.path, alias: "gpu-01" }, file: lab, line: 1, patterns: ["gpu-01"], editable: true, group: "lab" },
        { identity: { path: lab.path, alias: "gpu-02" }, file: lab, line: 4, patterns: ["gpu-02"], editable: true, group: "lab" },
      ],
      groups: [group("home"), group("lab"), group("work")],
    };
    const saved = { transactionId: "t1", written: ["sshc/metadata.json"], preview: { operation: "config.groups", diffs: [] } };

    async function renderPage() {
      render(<ToastProvider><RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} /></ToastProvider>);
      return within(await screen.findByRole("navigation", { name: "Groups" }));
    }

    async function openGroupMenu(name: string) {
      const user = userEvent.setup();
      const groups = within(screen.getByRole("navigation", { name: "Groups" }));
      await user.click(groups.getByRole("button", { name: `Actions for ${name}` }));
      return user;
    }

    it("opens every connection in a group and its subgroups from the group's menu", async () => {
      const nested = {
        ...threeGroups,
        hosts: [
          ...threeGroups.hosts,
          { identity: { path: lab.path, alias: "gpu-03" }, file: lab, line: 7, patterns: ["gpu-03"], editable: true, group: "lab/rack" },
        ],
        groups: [...threeGroups.groups, group("lab/rack")],
      };
      vi.mocked(configApi.overview).mockResolvedValue(nested);
      const onOpenSSHSessions = vi.fn(async () => undefined);
      render(<ToastProvider><ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onOpenSSHSessions={onOpenSSHSessions} onInspector={() => undefined} onNavigateLocation={vi.fn()} /></ToastProvider>);
      await screen.findByRole("navigation", { name: "Groups" });
      const user = await openGroupMenu("lab");
      await user.click(screen.getByRole("menuitem", { name: "Connect all" }));
      expect(onOpenSSHSessions).toHaveBeenCalledExactlyOnceWith(["gpu-01", "gpu-02", "gpu-03"]);
    });

    it("offers nothing to open for a group without connections", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      await renderPage();
      await openGroupMenu("home");
      expect(screen.getByRole("menuitem", { name: "Connect all" })).toBeDisabled();
    });

    it("starts a new connection in the group the list is narrowed to", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      const groups = await renderPage();
      const user = userEvent.setup();
      await user.click(groups.getByRole("button", { name: "lab" }));
      await user.click(screen.getByRole("button", { name: "Add connection" }));

      const form = await screen.findByRole("form", { name: "New connection" });
      expect(within(form).getByLabelText("Group")).toHaveValue("lab");
    });

    it("starts a new connection in no group while the list shows every connection", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      await renderPage();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Add connection" }));

      const form = await screen.findByRole("form", { name: "New connection" });
      expect(within(form).getByLabelText("Group")).toHaveValue("");
    });

    it("closes a new connection that only has the narrowed group without asking", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      const groups = await renderPage();
      const user = userEvent.setup();
      await user.click(groups.getByRole("button", { name: "lab" }));
      await user.click(screen.getByRole("button", { name: "Add connection" }));
      await screen.findByRole("form", { name: "New connection" });
      await user.click(screen.getByRole("button", { name: /^gpu-01/ }));

      await waitFor(() => expect(configApi.host).toHaveBeenCalledWith(lab.path, "gpu-01"));
      expect(screen.queryByRole("dialog", { name: "Discard changes" })).not.toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "New connection" })).not.toBeInTheDocument();
    });

    it("asks before dropping a new connection whose group was changed from the narrowed one", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      const groups = await renderPage();
      const user = userEvent.setup();
      await user.click(groups.getByRole("button", { name: "lab" }));
      await user.click(screen.getByRole("button", { name: "Add connection" }));
      const form = await screen.findByRole("form", { name: "New connection" });
      await user.selectOptions(within(form).getByLabelText("Group"), "work");
      await user.click(screen.getByRole("button", { name: /^gpu-01/ }));

      expect(await screen.findByRole("dialog", { name: "Discard changes" })).toHaveTextContent("Discard the new connection you are filling in?");
    });

    it("moves a group up with one save that numbers every sibling in its new place", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      vi.mocked(configApi.save).mockResolvedValue(saved);
      await renderPage();
      let user = await openGroupMenu("home");
      expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
      await user.keyboard("{Escape}");

      user = await openGroupMenu("lab");
      await user.click(screen.getByRole("menuitem", { name: "Move up" }));
      await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
        kind: "groups",
        groupsBase: [],
        groups: [{ name: "lab", order: 0 }, { name: "home", order: 1 }, { name: "work", order: 2 }],
      }));
    });

    it("reads the open connection again after a group is moved, so that it can be saved on top of the file that changed", async () => {
      const reorderedContents = "Include connections/lab/*.conf\nInclude connections/home/*.conf\n\nHost bastion\n\tPort 2022\n";
      const reread = {
        ...detail,
        form: { ...detail.form, fields: [{ line: 5, keyword: "Port", values: ["2022"], category: "basic", editable: true }] },
        file: { ...detail.file, contents: reorderedContents },
      };
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      vi.mocked(configApi.save).mockResolvedValue(saved);
      vi.mocked(configApi.host).mockResolvedValueOnce(detail as never).mockResolvedValue(reread as never);
      vi.mocked(configApi.updateConnection).mockResolvedValue({
        transactionId: "t2", written: ["config"], preview: { operation: "connection.update", diffs: [] },
      });
      await renderPage();
      let user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /^bastion/ }));
      expect(await screen.findByLabelText("Port")).toHaveValue("22");

      user = await openGroupMenu("lab");
      await user.click(screen.getByRole("menuitem", { name: "Move up" }));
      await waitFor(() => expect(screen.getByLabelText("Port")).toHaveValue("2022"));
      await user.clear(screen.getByLabelText("Port"));
      await user.type(screen.getByLabelText("Port"), "2223");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(configApi.updateConnection).toHaveBeenCalledWith(expect.objectContaining({ base: reorderedContents })));
    });

    it("reads the open connection again after another group is deleted", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      vi.mocked(configApi.deleteGroup).mockResolvedValue({
        transactionId: "t-group", written: ["config"], undoSeconds: 30, preview: { operation: "config.group_delete", diffs: [] },
      });
      await renderPage();
      let user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /^bastion/ }));
      await screen.findByLabelText("Port");
      expect(configApi.host).toHaveBeenCalledTimes(1);

      user = await openGroupMenu("work");
      await user.click(screen.getByRole("menuitem", { name: "Delete…" }));
      await user.click(screen.getByRole("button", { name: "Delete group" }));

      await waitFor(() => expect(configApi.host).toHaveBeenCalledTimes(2));
      expect(configApi.host).toHaveBeenLastCalledWith("config", "bastion");
    });

    it("makes and moves no group while the open connection has unsaved changes, which reading it again would drop", async () => {
      vi.mocked(configApi.overview).mockResolvedValue({
        ...threeGroups,
        notices: [{ code: "group_not_declared", path: "connections/old", detail: "old" }],
      });
      const groups = await renderPage();
      let user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /^bastion/ }));
      await user.type(await screen.findByLabelText("Port"), "22");

      expect(groups.getByRole("button", { name: "New group" })).toBeDisabled();
      await user.click(groups.getByText("Folder checks: 1"));
      expect(groups.getByRole("button", { name: "Make it a group" })).toBeDisabled();
      user = await openGroupMenu("lab");
      expect(screen.getByRole("menuitem", { name: "New group inside" })).toBeDisabled();
      expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
      await user.keyboard("{Escape}");

      await user.click(screen.getByRole("button", { name: "Discard changes" }));
      expect(groups.getByRole("button", { name: "New group" })).toBeEnabled();
      expect(groups.getByRole("button", { name: "Make it a group" })).toBeEnabled();
    });

    it("waits with moving and hiding groups while the editor of a group has unsaved changes, so that they are not dropped", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      await renderPage();
      let user = await openGroupMenu("work");
      await user.click(screen.getByRole("menuitem", { name: "Edit" }));
      await user.type(await screen.findByLabelText("User"), "deploy");

      user = await openGroupMenu("home");
      expect(screen.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
      expect(screen.getByRole("menuitem", { name: "Move down" })).toHaveAttribute("title", "Save or discard your unsaved changes first.");
      expect(screen.getByRole("menuitem", { name: "Hide in Connections" })).toBeDisabled();
      await user.keyboard("{Escape}");
      expect(screen.getByLabelText("User")).toHaveValue("deploy");

      await user.click(screen.getByRole("button", { name: "Discard changes" }));
      await openGroupMenu("home");
      expect(screen.getByRole("menuitem", { name: "Move down" })).toBeEnabled();
      expect(screen.getByRole("menuitem", { name: "Hide in Connections" })).toBeEnabled();
    });

    it("waits with renaming a connection while the editor of a group has unsaved changes, because renaming a jump host rewrites the group", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      await renderPage();
      const user = await openGroupMenu("lab");
      await user.click(screen.getByRole("menuitem", { name: "Edit" }));
      await user.type(await screen.findByLabelText("User"), "deploy");

      await user.click(screen.getByRole("button", { name: "Actions for gpu-01" }));
      expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDisabled();
      expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveAttribute("title", "Save or discard your unsaved changes first.");
      await user.keyboard("{Escape}");

      await user.click(screen.getByRole("button", { name: "Discard changes" }));
      await user.click(screen.getByRole("button", { name: "Actions for gpu-01" }));
      expect(screen.getByRole("menuitem", { name: "Rename" })).toBeEnabled();
    });

    it("hides only a group with no connections of its own, and shows hidden groups on request", async () => {
      const hidden = { ...threeGroups, metadata: { schemaVersion: 10, presets: [{ id: "default" }], groups: [{ name: "work", hidden: true }] } };
      vi.mocked(configApi.overview).mockResolvedValueOnce(threeGroups).mockResolvedValue(hidden);
      vi.mocked(configApi.save).mockResolvedValue(saved);
      const groups = await renderPage();
      let user = await openGroupMenu("lab");
      const hideLab = screen.getByRole("menuitem", { name: "Hide in Connections" });
      expect(hideLab).toBeDisabled();
      expect(hideLab).toHaveAttribute("title", "A group with connections directly in it cannot be hidden.");
      await user.keyboard("{Escape}");

      user = await openGroupMenu("work");
      await user.click(screen.getByRole("menuitem", { name: "Hide in Connections" }));
      await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({ kind: "groups", groupsBase: [], groups: [{ name: "work", hidden: true }] }));
      await waitFor(() => expect(groups.queryByRole("button", { name: "work" })).not.toBeInTheDocument());

      await user.click(groups.getByRole("button", { name: "Show hidden groups (1)" }));
      expect(groups.getByRole("button", { name: "work" })).toHaveTextContent("Hidden");
      await user.click(groups.getByRole("button", { name: "Actions for work" }));
      expect(screen.getByRole("menuitem", { name: "Stop hiding" })).toBeEnabled();
    });

    it("offers to undo deleting a group, and undoing asks the engine to undo that change", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      vi.mocked(configApi.deleteGroup).mockResolvedValue({
        transactionId: "t-group", written: [], undoSeconds: 30, preview: { operation: "config.group_delete", diffs: [] },
      });
      vi.mocked(configApi.undoChange).mockResolvedValue({ transactionId: "t-undo", written: [] });
      render(
        <WithDeletionUndo>
          <ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} onNavigateLocation={vi.fn()} />
        </WithDeletionUndo>,
      );
      await screen.findByRole("navigation", { name: "Groups" });

      const user = await openGroupMenu("work");
      await user.click(screen.getByRole("menuitem", { name: "Delete…" }));
      await user.click(screen.getByRole("button", { name: "Delete group" }));
      const notice = (await screen.findByRole("button", { name: "Undo" })).closest("[data-deletion-undo-toast]");
      expect(notice).toHaveTextContent("Deleted work.");
      await user.click(screen.getByRole("button", { name: "Undo" }));

      await waitFor(() => expect(configApi.undoChange).toHaveBeenCalledWith("t-group"));
    });

    it("folds the folder checks above the groups and declares a folder as a group from there", async () => {
      vi.mocked(configApi.overview).mockResolvedValue({
        ...threeGroups,
        notices: [
          { code: "group_not_declared", path: "connections/old", detail: "old" },
          { code: "group_file_unreached", path: "connections/old/10-old.conf" },
        ],
      });
      vi.mocked(configApi.save).mockResolvedValue(saved);
      const user = userEvent.setup();
      const groups = await renderPage();
      await user.click(await groups.findByText("Folder checks: 1"));
      expect(groups.getByText("connections/old/ is not read: no Include line names it.")).toBeVisible();
      // The file inside the folder is the same problem, so it is not listed again, beside the groups or in the pane.
      expect(screen.queryByText(/10-old\.conf/)).not.toBeInTheDocument();

      await user.click(groups.getByRole("button", { name: "Make it a group" }));
      await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({ kind: "groups", groupsBase: [], groups: [{ name: "old" }] }));
    });

    it("lists the files and keys in the folders of the group being edited", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(threeGroups);
      vi.mocked(keysApi.inventory).mockResolvedValue({
        items: [
          { id: "a", relativePath: "keys/lab/lab_ed25519", kind: "private_key", fingerprint: "SHA256:a" },
          { id: "b", relativePath: "keys/lab/lab_ed25519.pub", kind: "public_key", fingerprint: "SHA256:a" },
        ],
        unreadable: [], agentDelegations: [], unresolvedReferences: [], agentAvailable: false, agentIdentities: [],
      } as never);
      await renderPage();
      const user = await openGroupMenu("lab");
      await user.click(screen.getByRole("menuitem", { name: "Edit" }));
      const folders = within(await screen.findByRole("region", { name: "Folders" }));
      expect(folders.getByText("connections/lab/")).toBeInTheDocument();
      expect(folders.getByText("10-gpu.conf")).toBeInTheDocument();
      expect(folders.getByText("gpu-01, gpu-02")).toBeInTheDocument();
      expect(await folders.findByText("lab_ed25519")).toBeInTheDocument();
      expect(folders.getByText(".pub")).toBeInTheDocument();
      expect(folders.getByText("Include connections/lab/*.conf")).toBeInTheDocument();
    });
  });

  it("uses the expanded management tree instead of the quick-connect browser", async () => {
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [
        ...overview.hosts,
        {
          identity: { path: "", alias: "" },
          file: { path: "config", absolute: "/home/tester/.ssh/config" },
          line: 9,
          patterns: ["*"],
          wildcard: true,
          editable: true,
        },
      ],
    });
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections/servers", search: "" }}
      />,
    );

    const tree = await screen.findByRole("navigation", { name: "Connections" });
    expect(within(tree).getByRole("button", { name: "bastion" })).toBeInTheDocument();
    expect(within(tree).queryByRole("button", { name: /Host \*/ })).not.toBeInTheDocument();
  });

  it("replaces the bare section URL with the default server browser and discards old query state", async () => {
    const onNavigateLocation = vi.fn();
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections", search: "?tab=raw" }}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await waitFor(() => expect(configApi.overview).toHaveBeenCalled());
    expect(onNavigateLocation).toHaveBeenCalledWith("/connections/servers", { replace: true });
    expect(configApi.host).not.toHaveBeenCalled();
  });

  it("offers a resizable divider between the connection list and the open connection", async () => {
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections/servers", search: "?path=config&host=bastion&panel=basic" }}
        onNavigateLocation={vi.fn()}
      />,
    );
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "bastion"));
    const handle = await screen.findByRole("separator", { name: "Resize the connection list" });
    expect(handle).toHaveAttribute("aria-valuenow", "300");
    Object.defineProperty(handle, "setPointerCapture", { value: vi.fn(), configurable: true });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 3, clientX: 300 });
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 360 });
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 360 });
    await waitFor(() => expect(handle).toHaveAttribute("aria-valuenow", "360"));
    expect(window.localStorage.getItem("sshc.connections.list-width.v2")).toBe("360");
    vi.restoreAllMocks();
  });

  it("gives the list the whole width while nothing is open, with the last connection in a column and the group left to the heading", async () => {
    vi.mocked(recentConnectionsApi.recentConnections).mockResolvedValue({
      connections: [{ alias: "bastion", lastConnectedAt: new Date().toISOString() }],
    } as never);
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    const row = await screen.findByRole("button", { name: "bastion" });
    expect(await within(row).findByTitle(/^Last connected today/i)).toHaveTextContent(/^today/i);
    expect(row).not.toHaveTextContent("Ungrouped");
    expect(screen.queryByRole("separator", { name: "Resize the connection list" })).not.toBeInTheDocument();
  });

  it("keeps the list beside the right pane while nothing is open when the right pane has a notice", async () => {
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      notices: [{ code: "include_missing", severity: "warning", path: "config", message: "Include points at a missing file" }],
    } as never);
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    expect(await screen.findByRole("separator", { name: "Resize the connection list" })).toBeInTheDocument();
    expect(recentConnectionsApi.recentConnections).not.toHaveBeenCalled();
  });

  it("opens a connection and tab from the URL", async () => {
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{
          pathname: "/connections/servers",
          search: "?path=config&host=bastion&panel=advanced",
        }}
        onNavigateLocation={vi.fn()}
      />,
    );

    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "bastion"));
    expect(await screen.findByRole("tab", { name: "Advanced" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Other settings" })).toBeVisible();
  });

  it("keeps an open connection visible when the selected tree item is clicked again", async () => {
    const user = userEvent.setup();
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{
          pathname: "/connections/servers",
          search: "?path=config&host=bastion&panel=basic",
        }}
        onNavigateLocation={vi.fn()}
      />,
    );

    const port = await screen.findByLabelText("Port");
    const tree = screen.getByRole("navigation", { name: "Connections" });
    await user.click(within(tree).getByRole("button", { name: "bastion" }));

    expect(screen.getByLabelText("Port")).toBe(port);
    expect(screen.getByRole("heading", { name: "bastion" })).toBeInTheDocument();
    expect(configApi.host).toHaveBeenCalledTimes(1);
  });

  it("writes connection selection and tab changes to browser history", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections/servers", search: "" }}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    expect(onNavigateLocation).toHaveBeenCalledWith(
      "/connections/servers?path=config&host=bastion&panel=basic",
    );

    await user.click(await screen.findByRole("tab", { name: "Resolved values" }));
    expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=config&host=bastion&panel=analysis",
    );
  });

  it("changes the group scope without refetching or losing the selected draft", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [{ ...overview.hosts[0], group: "home" }],
      groups: [{
        name: "home",
        directory: "connections/home",
        keyDirectory: "keys/home",
        memberCount: 1,
        directoryPresent: true,
      }],
    } as never);
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{
          pathname: "/connections/servers",
          search: "?path=config&host=bastion&panel=basic",
        }}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await screen.findByRole("heading", { name: "bastion" });
    const port = await screen.findByLabelText("Port");
    await waitFor(() => expect(port).toHaveValue("22"));
    await user.clear(port);
    await user.type(port, "2222");
    expect(configApi.host).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "home" }));
    expect(screen.getByRole("region", { name: "home group, 1 connections" })).toBeInTheDocument();
    expect(onNavigateLocation).not.toHaveBeenCalled();
    expect(configApi.host).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Port")).toHaveValue("2222");
  });

  it("recovers from invalid connection URLs, including removed group routes", async () => {
    const onNavigateLocation = vi.fn();
    const harness = render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections/files", search: "" }}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    expect(await screen.findByText("This connection URL is not recognised.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to servers" }));
    expect(onNavigateLocation).toHaveBeenCalledWith("/connections/servers", { replace: true });

    harness.rerender(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections/groups/gone", search: "" }}
        onNavigateLocation={onNavigateLocation}
      />,
    );
    expect(await screen.findByText("This connection URL is not recognised.")).toBeInTheDocument();
  });

  it("shows a recovery action when a deep-linked connection no longer exists", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.host).mockRejectedValue(new Error("not found"));
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        location={{ pathname: "/connections/servers", search: "?path=config&host=gone&panel=basic" }}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Back to connections" }));
    expect(onNavigateLocation).toHaveBeenCalledWith("/connections/servers", { replace: true });
  });

  it("keeps selection-specific notices out of the empty detail pane", async () => {
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      notices: [
        { code: "wildcard_shadow", path: "config", line: 9 },
        { code: "unnamed_host_block", path: "config", line: 9 },
        { code: "duplicate_alias", path: "config", line: 1 },
      ],
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    expect(await screen.findByText(/Another block declares the same alias/)).toBeInTheDocument();
    expect(screen.queryByText(/catch-all block can override/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no concrete alias/)).not.toBeInTheDocument();
  });

  describe("on a phone, where the list and what is open from it take turns", () => {
    beforeEach(showPhoneLayout);
    afterEach(resetMouseDesktopForTests);

    const withEveryNotice = {
      ...overview,
      metadata: { ...overview.metadata, hosts: [{ identity: { path: "config", alias: "retired" }, tags: ["old"], orphan: true }] },
      notices: [
        { code: "group_not_declared", path: "connections/old", detail: "old" },
        { code: "duplicate_alias", path: "config", line: 1 },
      ],
    };
    const everyFold = ["Folder checks: 1", "Warnings (1)", "Settings without a connection: 1"];

    it("puts every notice over the list, folded to its count, and nowhere else", async () => {
      vi.mocked(configApi.overview).mockResolvedValue(withEveryNotice);
      render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

      const list = within(await screen.findByRole("navigation", { name: "Connections" }));
      for (const fold of everyFold) {
        expect(list.getByText(fold)).toBeVisible();
        expect(screen.getAllByText(fold)).toHaveLength(1);
      }
      expect(list.getByText("retired in config")).not.toBeVisible();
    });

    it("says once why an operation from over the list was refused, until that is dismissed", async () => {
      const user = userEvent.setup();
      vi.mocked(configApi.overview).mockResolvedValue(withEveryNotice);
      vi.mocked(configApi.save).mockRejectedValue(new ApiError("metadata_changed", 409, {
        code: "metadata_changed",
        message: "metadata changed since it was loaded; reload before saving",
      }));
      render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

      await user.click(await screen.findByText("Settings without a connection: 1"));
      await user.click(screen.getByRole("button", { name: "Discard retired settings" }));
      const refusal = await screen.findByRole("alert");
      expect(refusal).toHaveTextContent("sshc settings changed in another window, the CLI or sync");
      await user.click(within(refusal).getByRole("button", { name: "Hide this notice" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("shows only the warnings about the open connection beside it", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      notices: [
        { code: "duplicate_alias", path: "conf.d/extra.conf", line: 4, detail: "bastion", related: { path: "config", line: 1 } },
        // edge の重複は bastion と同じファイル（config）にあるが、bastion についての警告ではない。
        { code: "duplicate_alias", path: "config", line: 9, detail: "edge", related: { path: "conf.d/edge.conf", line: 1 } },
      ],
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} onNavigateLocation={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "bastion" }));

    expect(await screen.findByText(/^bastion is declared in both config:1 and conf\.d\/extra\.conf:4/)).toBeInTheDocument();
    expect(screen.queryByText(/^edge is declared/)).not.toBeInTheDocument();
    expect(screen.getByText("Warnings (1)")).toBeInTheDocument();
  });

  it("loads the tree, opens a host and saves a Basic field with the loaded base", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "connection.update", diffs: [] },
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    const input = await screen.findByLabelText("Port");
    await user.clear(input);
    await user.type(input, "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(configApi.updateConnection).toHaveBeenCalledWith({
      identity: { path: "config", alias: "bastion" },
      base: "Host bastion\n\tPort 22\n",
      port: { action: "set", value: 2222 },
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    }));
    expect(configApi.host).toHaveBeenCalledWith("config", "bastion");
  });

  it("shares one committed resource load between the summary and persistent Basic editor", async () => {
    const user = userEvent.setup();
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    expect(await screen.findByText("bastion:22")).toBeInTheDocument();
    expect(keysApi.inventory).toHaveBeenCalledTimes(1);
    expect(vaultApi.passwordVault).toHaveBeenCalledTimes(1);
    expect(credentialsApi.credentials).toHaveBeenCalledTimes(1);
    expect(vaultApi.passwordEligibility).toHaveBeenCalledTimes(1);

    const port = screen.getByLabelText("Port");
    await user.clear(port);
    await user.type(port, "2222");
    expect(screen.getByText("bastion:22")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^bastion/ })).not.toHaveAttribute("draggable", "true");

    await user.click(within(screen.getByRole("region", { name: "bastion" })).getByRole("button", { name: "Actions for this connection" }));
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("tab", { name: "Resolved values" }));
    await user.click(screen.getByRole("tab", { name: "Basic" }));
    expect(screen.getByLabelText("Port")).toHaveValue("2222");
  });

  it("keeps a single action panel while the page renders again with it open", async () => {
    const user = userEvent.setup();
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Rename");
    await user.click(screen.getByRole("tab", { name: "Resolved values" }));
    await user.click(screen.getByRole("tab", { name: "Basic" }));

    expect(screen.getAllByLabelText("Rename alias")).toHaveLength(1);
  });

  it("registers a same-identity-aware navigation blocker and beforeunload guard for drafts", async () => {
    const user = userEvent.setup();
    let blocker: ((next: { pathname: string; search: string }) => boolean) | null = null;
    const onNavigationBlockerChange = vi.fn((next) => {
      blocker = next;
    });
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigationBlockerChange={onNavigationBlockerChange}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.clear(screen.getByLabelText("Port"));
    await user.type(screen.getByLabelText("Port"), "2222");
    await waitFor(() => expect(blocker).not.toBeNull());
    const activeBlocker = blocker as unknown as (next: { pathname: string; search: string }) => boolean;

    expect(activeBlocker({
      pathname: "/connections/servers",
      search: "?path=config&host=bastion&panel=analysis",
    })).toBe(true);
    expect(activeBlocker({ pathname: "/keys", search: "" })).toBe(false);
    const discardDialog = await screen.findByRole("dialog", { name: "Discard changes" });
    await user.click(within(discardDialog).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog", { name: "Discard changes" })).not.toBeInTheDocument();

    const beforeUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeUnload);
    expect(beforeUnload.defaultPrevented).toBe(true);

    expect(activeBlocker({ pathname: "/keys", search: "" })).toBe(false);
    const confirmedDialog = await screen.findByRole("dialog", { name: "Discard changes" });
    await user.click(within(confirmedDialog).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(onNavigationBlockerChange).toHaveBeenLastCalledWith(null));
  });

  it("リモートセッションの切り替えで下書きを破棄すると、ターミナルへ移る代わりに切り替えを続ける", async () => {
    const user = userEvent.setup();
    const navigation = captureNavigationBlocker();
    const onNavigateLocation = vi.fn();
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.clear(screen.getByLabelText("Port"));
    await user.type(screen.getByLabelText("Port"), "2222");
    await waitFor(() => expect(navigation.registered()).toBe(true));
    const switchRunTarget = vi.fn();
    onNavigateLocation.mockClear();

    expect(navigation.askToLeave(switchRunTarget)).toBe(false);
    const dialog = await screen.findByRole("dialog", { name: "Discard changes" });
    expect(switchRunTarget).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));

    expect(switchRunTarget).toHaveBeenCalledOnce();
    expect(onNavigateLocation).not.toHaveBeenCalled();
  });

  it("does not bring back a connection being created after it was discarded by leaving the page", async () => {
    const user = userEvent.setup();
    const onCreationDraftChange = vi.fn();
    const onNavigateLocation = vi.fn();
    let blocker: ((next: { pathname: string; search: string }) => boolean) | null = null;
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        creationDraft={{
          alias: "pelican", group: "", hostName: "", user: "", port: "", proxyJump: "", vpn: "",
          authentication: "ask_on_connect", savedCredential: "", newCredential: "", keyId: "",
        }}
        location={{ pathname: "/connections/servers", search: "?new=1" }}
        onCreationDraftChange={onCreationDraftChange}
        onNavigateLocation={onNavigateLocation}
        onNavigationBlockerChange={(next) => { blocker = next; }}
      />,
    );
    expect(await screen.findByLabelText("Connection name")).toHaveValue("pelican");
    await waitFor(() => expect(blocker).not.toBeNull());

    act(() => { expect(blocker?.({ pathname: "/keys", search: "" })).toBe(false); });
    const dialog = await screen.findByRole("dialog", { name: "Discard changes" });
    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));

    expect(onNavigateLocation).toHaveBeenCalledWith("/keys");
    expect(onCreationDraftChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps the selected connection and draft when a guarded host switch is rejected", async () => {
    const user = userEvent.setup();
    const edgeHost = {
      ...overview.hosts[0],
      identity: { path: "config", alias: "edge" },
      patterns: ["edge"],
      line: 4,
    };
    const edgeDetail = {
      ...detail,
      form: { ...detail.form, entry: edgeHost, raw: "Host edge\n\tPort 22\n" },
      metadata: { identity: edgeHost.identity },
      effective: { ...detail.effective, alias: "edge" },
      file: { ...detail.file, contents: "Host edge\n\tPort 22\n", digest: "edge" },
    };
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [...overview.hosts, edgeHost],
    } as never);
    vi.mocked(configApi.host).mockImplementation(async (_path, alias) =>
      alias === "edge" ? edgeDetail as never : detail as never);
    let blocker: ((next: { pathname: string; search: string }) => boolean) | null = null;
    const onNavigateLocation = vi.fn((url: string) => {
      const next = new URL(url, "http://localhost");
      return blocker?.({ pathname: next.pathname, search: next.search }) ?? true;
    });
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
        onNavigationBlockerChange={(next) => {
          blocker = next;
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await user.clear(screen.getByLabelText("Port"));
    await user.type(screen.getByLabelText("Port"), "2222");
    await user.click(screen.getByRole("button", { name: /^edge/ }));

    const firstDialog = await screen.findByRole("dialog", { name: "Discard changes" });
    expect(configApi.host).not.toHaveBeenCalledWith("config", "edge");
    expect(screen.getByRole("heading", { name: "bastion" })).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toHaveValue("2222");
    await user.click(within(firstDialog).getByRole("button", { name: "Keep editing" }));

    await user.click(screen.getByRole("button", { name: /^edge/ }));
    const secondDialog = await screen.findByRole("dialog", { name: "Discard changes" });
    await user.click(within(secondDialog).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("heading", { name: "edge" })).toBeInTheDocument();
    expect(configApi.host).toHaveBeenCalledWith("config", "edge");
  });

  it("reports a post-commit reload failure as saved instead of inviting a duplicate save", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "connection.update", diffs: [] },
    });
    vi.mocked(configApi.host)
      .mockResolvedValueOnce(detail as never)
      .mockRejectedValueOnce(new Error("reload failed"));

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    const input = await screen.findByLabelText("Port");
    await user.clear(input);
    await user.type(input, "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(
      "The settings were saved, but the updated connection could not be loaded. Reload this connection.",
    )).toBeInTheDocument();
    expect(screen.queryByText(/Nothing was changed/)).not.toBeInTheDocument();
    expect(configApi.updateConnection).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Port")).toHaveValue("2222");
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reload saved connection" })).toBeEnabled();
    // 編集が止まっている理由なので、読み直しが通るまで消せない。
    expect(screen.queryByRole("button", { name: "Hide this notice" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reload saved connection" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled());
  });

  it("does not show a connection's reload failure after moving to another connection", async () => {
    const user = userEvent.setup();
    const edgeHost = {
      ...overview.hosts[0],
      identity: { path: "config", alias: "edge" },
      patterns: ["edge"],
      line: 4,
    };
    const edgeDetail = {
      ...detail,
      form: { ...detail.form, entry: edgeHost, raw: "Host edge\n\tPort 22\n" },
      metadata: { identity: edgeHost.identity },
      effective: { ...detail.effective, alias: "edge" },
      file: { ...detail.file, contents: "Host edge\n\tPort 22\n", digest: "edge" },
    };
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [...overview.hosts, edgeHost],
    } as never);
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "connection.update", diffs: [] },
    });
    vi.mocked(configApi.host)
      .mockResolvedValueOnce(detail as never)
      .mockRejectedValueOnce(new Error("reload failed"))
      .mockResolvedValue(edgeDetail as never);
    const failure = "The settings were saved, but the updated connection could not be loaded. Reload this connection.";

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    const input = await screen.findByLabelText("Port");
    await user.clear(input);
    await user.type(input, "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(failure)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^edge/ }));

    expect(await screen.findByRole("heading", { name: "edge" })).toBeInTheDocument();
    expect(screen.queryByText(failure)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload saved connection" })).not.toBeInTheDocument();
  });

  it("opens the selected host in an embedded terminal only after an explicit connect action", async () => {
    const user = userEvent.setup();
    const onOpenSSHSession = vi.fn(async () => undefined);
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onOpenSSHSession={onOpenSSHSession}
        onInspector={() => undefined}
      />,
    );

    expect(onOpenSSHSession).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "bastion" }));
    expect(onOpenSSHSession).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Connect" }));

    expect(onOpenSSHSession).toHaveBeenCalledWith("bastion");
  });

  it("keeps connection-specific display settings in the fourth editor tab", async () => {
    const user = userEvent.setup();
    const inspector = vi.fn();
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={inspector} />);

    await waitFor(() => expect(inspector).toHaveBeenCalled());
    expect(inspector.mock.calls.every(([content]) => content === null)).toBe(true);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));

    expect(screen.getByRole("tabpanel", { name: "Display & terminal" })).toBeVisible();
    expect(screen.getByLabelText("Remote text encoding")).toBeVisible();
    expect(inspector.mock.calls.every(([content]) => content === null)).toBe(true);
  });

  it("saves the sshc settings only when Save is pressed, and holds the connection until then", async () => {
    const user = userEvent.setup();
    const savedDetail = { ...detail, metadata: { ...detail.metadata, encoding: "shift_jis" } };
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["sshc/metadata.json"], preview: { operation: "config.metadata", diffs: [] },
    });
    vi.mocked(configApi.host)
      .mockResolvedValueOnce(detail as never)
      .mockResolvedValue(savedDetail as never);
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "shift_jis");

    expect(configApi.save).not.toHaveBeenCalled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^bastion/ })).not.toHaveAttribute("draggable", "true");

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledTimes(1));
    // 送るのはこの接続 1 件と、読み込んだときのその値だけで、metadata 全体は送らない。
    expect(configApi.save).toHaveBeenCalledWith({
      kind: "metadata",
      path: "config",
      alias: "bastion",
      hostMetadataBase: { identity: { path: "config", alias: "bastion" } },
      hostMetadata: { identity: { path: "config", alias: "bastion" }, encoding: "shift_jis" },
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    expect(screen.getByLabelText("Remote text encoding")).toHaveValue("shift_jis");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
  });

  // 書き込みは成功したが、ページがまだ一覧を読み直している途中の状態にする。edge は、
  // その途中で選ぶ別の接続である。
  function renderWhileTheListReloads() {
    const edgeHost = { ...overview.hosts[0], identity: { path: "config", alias: "edge" }, patterns: ["edge"], line: 4 };
    const listed = { ...overview, hosts: [...overview.hosts, edgeHost] };
    let finishListReload: () => void = () => undefined;
    vi.mocked(configApi.overview)
      .mockResolvedValueOnce(listed as never)
      .mockImplementation(() => new Promise((resolve) => {
        finishListReload = () => resolve(listed as never);
      }));
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "config.save", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    return { finishListReload: () => finishListReload() };
  }

  async function chooseEdgeRightAfterTheWrite(user: ReturnType<typeof userEvent.setup>) {
    await waitFor(() => expect(configApi.save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(configApi.overview).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole("button", { name: /^edge/ }));
  }

  it("asks nothing when another connection is chosen right after the sshc settings are saved", async () => {
    const user = userEvent.setup();
    const { finishListReload } = renderWhileTheListReloads();

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "shift_jis");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await chooseEdgeRightAfterTheWrite(user);

    expect(screen.queryByRole("dialog", { name: "Discard changes" })).not.toBeInTheDocument();
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "edge"));
    await act(async () => finishListReload());
  });

  it("asks nothing when another connection is chosen right after a Raw block is saved", async () => {
    const user = userEvent.setup();
    const { finishListReload } = renderWhileTheListReloads();

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await chooseConnectionAction(user, "bastion", "Edit as text");
    await user.type(screen.getByLabelText(/Block text/), "\tCompression yes\n");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await chooseEdgeRightAfterTheWrite(user);

    expect(screen.queryByRole("dialog", { name: "Discard changes" })).not.toBeInTheDocument();
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "edge"));
    await act(async () => finishListReload());
  });

  describe("changing the connection name in the block text", () => {
    const edgeHost = { ...overview.hosts[0]!, identity: { path: "config", alias: "edge" }, patterns: ["edge"], line: 4 };
    const renamedHost = { ...overview.hosts[0]!, identity: { path: "config", alias: "bastion2" }, patterns: ["bastion2"] };

    // saveBlockText は、bastion のブロックをテキストで書き換えて保存する。hostsAfterwards は、保存したあとの一覧である。
    async function saveBlockText(hostsAfterwards: typeof overview.hosts) {
      const user = userEvent.setup();
      vi.mocked(configApi.overview).mockResolvedValue({ ...overview, hosts: [...overview.hosts, edgeHost] });
      vi.mocked(configApi.save).mockImplementation(async () => {
        vi.mocked(configApi.overview).mockResolvedValue({ ...overview, hosts: hostsAfterwards });
        vi.mocked(configApi.host).mockImplementation(async (_path, alias) => {
          if (alias !== "bastion2") throw new ApiError("host_not_found", 404, { code: "host_not_found", message: "not found" });
          return { ...detail, form: { ...detail.form, entry: renamedHost, raw: "Host bastion2\n\tPort 22\n" } } as never;
        });
        return { transactionId: "t1", written: ["config"], preview: { operation: "config.block_raw", diffs: [] } };
      });
      render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

      await user.click(await screen.findByRole("button", { name: /^bastion/ }));
      await chooseConnectionAction(user, "bastion", "Edit as text");
      await user.type(screen.getByLabelText(/Block text/), "\tCompression yes\n");
      await user.click(screen.getByRole("button", { name: "Save" }));
    }

    it("opens the connection under its new name, in the list and the URL too", async () => {
      await saveBlockText([renamedHost, edgeHost]);

      expect(await screen.findByRole("region", { name: "bastion2" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "bastion2" })).toBeInTheDocument();
      expect(window.location.search).toContain("host=bastion2");
      expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Reload saved connection" })).not.toBeInTheDocument();
    });

    it("closes the connection when no new name can be told, instead of offering a reload that always fails", async () => {
      await saveBlockText([edgeHost]);

      await waitFor(() => expect(window.location.search).toBe(""));
      expect(await screen.findByRole("heading", { name: "Choose a connection" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^bastion/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Reload saved connection" })).not.toBeInTheDocument();
    });
  });

  it("shows the list as it was saved even when another connection was chosen while it was read again", async () => {
    const user = userEvent.setup();
    const edgeHost = { ...overview.hosts[0]!, identity: { path: "config", alias: "edge" }, patterns: ["edge"], line: 4 };
    let finishListReload: () => void = () => undefined;
    vi.mocked(configApi.overview)
      .mockResolvedValueOnce({ ...overview, hosts: [...overview.hosts, edgeHost] })
      .mockImplementation(() => new Promise((resolve) => {
        finishListReload = () => resolve({ ...overview, hosts: [{ ...overview.hosts[0]!, hostName: "192.0.2.40" }, edgeHost] });
      }));
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "connection.update", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await user.type(await screen.findByLabelText("Host name or IP address"), "192.0.2.40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(configApi.overview).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole("button", { name: /^edge/ }));
    await act(async () => finishListReload());

    expect(await within(screen.getByRole("navigation", { name: "Connections" })).findByTitle("192.0.2.40")).toBeInTheDocument();
  });

  it("keeps the saved Basic values on screen while the saved connection is read again", async () => {
    const user = userEvent.setup();
    const { finishListReload } = renderWhileTheListReloads();
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "connection.update", diffs: [] },
    });

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    const port = await screen.findByLabelText("Port");
    await user.clear(port);
    await user.type(port, "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(configApi.overview).toHaveBeenCalledTimes(2));

    expect(screen.getByLabelText("Port")).toHaveValue("2222");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await act(async () => finishListReload());
  });

  it("asks nothing when another connection is chosen right after the Basic settings are saved", async () => {
    const user = userEvent.setup();
    const { finishListReload } = renderWhileTheListReloads();
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "connection.update", diffs: [] },
    });

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    const port = await screen.findByLabelText("Port");
    await user.clear(port);
    await user.type(port, "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(configApi.overview).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole("button", { name: /^edge/ }));

    expect(screen.queryByRole("dialog", { name: "Discard changes" })).not.toBeInTheDocument();
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "edge"));
    await act(async () => finishListReload());
  });

  it("moves the focus to the reload button when the reload after a save fails, without saying it is reloading", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview)
      .mockResolvedValueOnce(overview)
      .mockRejectedValue(new Error("reload failed"));
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["sshc/metadata.json"], preview: { operation: "config.metadata", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "shift_jis");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const reload = await screen.findByRole("button", { name: "Reload saved connection" });
    expect(reload).toHaveFocus();
    expect(screen.getByText("The settings were saved, but the updated connection could not be loaded. Reload this connection."))
      .toBeInTheDocument();
    expect(screen.queryByText(/Reloading the saved connection/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(screen.getByLabelText("Remote text encoding")).toBeDisabled();
  });

  it("leaves the focus alone when the reload after a save succeeds", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["sshc/metadata.json"], preview: { operation: "config.metadata", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "shift_jis");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Reload saved connection" })).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it("keeps the sshc draft and says why when the save is rejected", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("metadata_invalid", 400, {
      code: "metadata_invalid",
      message: "request rejected",
    }));
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "shift_jis");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("The sshc-only settings could not be saved. Check the error and save again."))
      .toBeInTheDocument();
    const preview = screen.getByRole("region", { name: "Save preview" });
    expect(preview).toHaveTextContent("Nothing was written.");
    expect(preview).not.toHaveTextContent("metadata_invalid");
    expect(screen.getByLabelText("Remote text encoding")).toHaveValue("shift_jis");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("says the sshc settings changed elsewhere and keeps the draft when the save is refused as stale", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("metadata_changed", 409, {
      code: "metadata_changed",
      message: "metadata changed since it was loaded; reload before saving",
    }));
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "shift_jis");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/sshc settings changed in another window, the CLI or sync/)).toBeInTheDocument();
    expect(screen.getByLabelText("Remote text encoding")).toHaveValue("shift_jis");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("says the settings changed elsewhere when discarding settings whose connection is gone is refused as stale", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      metadata: { schemaVersion: 10, presets: [{ id: "default" }], hosts: [{ identity: { path: "config", alias: "retired" }, tags: ["old"], orphan: true }] },
    });
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("metadata_changed", 409, {
      code: "metadata_changed",
      message: "metadata changed since it was loaded; reload before saving",
    }));
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Discard retired settings" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/sshc settings changed in another window, the CLI or sync/)).toBeInTheDocument();
    expect(screen.getByText("retired in config")).toBeInTheDocument();
  });

  it("keeps the settings whose connection is gone until the draft of the open connection is saved or discarded", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      metadata: { schemaVersion: 10, presets: [{ id: "default" }], hosts: [{ identity: { path: "config", alias: "retired" }, tags: ["old"], orphan: true }] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await user.type(await screen.findByLabelText("Port"), "22");
    expect(screen.getByRole("button", { name: "Discard retired settings" })).toBeDisabled();
    expect(screen.getByLabelText("Port")).toHaveValue("2222");

    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("button", { name: "Discard retired settings" })).toBeEnabled();
  });

  it("discards the sshc draft when leaving for another connection is confirmed", async () => {
    const user = userEvent.setup();
    const edgeHost = { ...overview.hosts[0], identity: { path: "config", alias: "edge" }, patterns: ["edge"], line: 4 };
    vi.mocked(configApi.overview).mockResolvedValue({ ...overview, hosts: [...overview.hosts, edgeHost] } as never);
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await user.click(await screen.findByRole("tab", { name: "Display & terminal" }));
    await user.selectOptions(screen.getByLabelText("Remote text encoding"), "euc-jp");
    await user.click(screen.getByRole("button", { name: /^edge/ }));

    const dialog = await screen.findByRole("dialog", { name: "Discard changes" });
    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "edge"));
    expect(configApi.save).not.toHaveBeenCalled();
  });

  it("keeps the diff of what was written on screen after the save reloads the host", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1",
      written: ["config"],
      preview: {
        operation: "connection.update",
        diffs: [{
          path: "config",
          lines: [
            { op: "delete", text: "\tPort 22", oldLine: 2 },
            { op: "insert", text: "\tPort 2299", newLine: 2 },
          ],
        }],
      },
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    const input = await screen.findByLabelText("Port");
    await user.clear(input);
    await user.type(input, "2299");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(configApi.host).toHaveBeenCalledTimes(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(configApi.host).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Save preview" })).toHaveTextContent("Port 2299");
  });

  it("discards the diff when a different connection is opened", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [
        ...overview.hosts,
        {
          identity: { path: "config", alias: "nas" },
          file: { path: "config", absolute: "/home/tester/.ssh/config" },
          line: 5, patterns: ["nas"], editable: true,
        },
      ],
    });
    vi.mocked(configApi.updateConnection).mockResolvedValue({
      transactionId: "t1",
      written: ["config"],
      preview: {
        operation: "connection.update",
        diffs: [{ path: "config", lines: [{ op: "insert", text: "\tPort 2299", newLine: 2 }] }],
      },
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    const input = await screen.findByLabelText("Port");
    await user.clear(input);
    await user.type(input, "2299");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/Port 2299/);

    await user.click(screen.getByRole("button", { name: "nas" }));

    await waitFor(() => expect(screen.queryByRole("region", { name: "Save preview" })).not.toBeInTheDocument());
  });

  it("says the newly selected connection is loading instead of asking to choose one", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [
        ...overview.hosts,
        {
          identity: { path: "config", alias: "nas" },
          file: { path: "config", absolute: "/home/tester/.ssh/config" },
          line: 5, patterns: ["nas"], editable: true,
        },
      ],
    });
    vi.mocked(configApi.host).mockImplementation(async (_path, alias) => {
      if (alias === "bastion") return detail as never;
      return await new Promise(() => undefined);
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: "bastion" }));
    expect(await screen.findByRole("heading", { name: /^bastion$/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "nas" }));

    expect(screen.queryByRole("heading", { name: /^bastion$/ })).not.toBeInTheDocument();
    // 一覧では nas が選ばれているので、「接続を選択」を出すと食い違う。
    expect(screen.getByText("Loading nas…").closest("[role=status]")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("heading", { name: "Choose a connection" })).not.toBeInTheDocument();
  });

  it("keeps pattern rules in Config and never asks for their host detail", async () => {
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [
        ...overview.hosts,
        {
          identity: { path: "", alias: "" },
          file: { path: "config", absolute: "/home/tester/.ssh/config" },
          line: 9, patterns: ["*"], wildcard: true, editable: true,
        },
      ],
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    expect(await screen.findByRole("button", { name: "bastion" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Host \*/ })).not.toBeInTheDocument();
    expect(configApi.host).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Choose a connection" })).toBeInTheDocument();
  });

  it("keeps the edit visible and shows the conflict when the file changed on disk", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.updateConnection).mockRejectedValue(new ApiError("config_conflict", 409, {
      code: "config_conflict",
      message: "request rejected",
      path: "config",
      conflict: {
        path: "config",
        externalChange: [{ op: "insert", text: "Host other", newLine: 3 }],
        localChange: [{ op: "delete", text: "\tPort 22", oldLine: 2 }],
      },
    }));

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    const input = await screen.findByLabelText("Port");
    await user.clear(input);
    await user.type(input, "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/changed outside this application/i);
    expect(screen.getByText("Changed on disk since you loaded it")).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toHaveValue("2222");

    await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Hide this notice" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Changed on disk since you loaded it")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toHaveValue("2222");
  });

  it("shows why a connection cannot be renamed to an existing alias", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("alias_already_declared", 409, {
      code: "alias_already_declared",
      message: "request rejected",
    }));
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Rename");
    await user.clear(screen.getByLabelText("Rename alias"));
    await user.type(screen.getByLabelText("Rename alias"), "nas");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toHaveTextContent(/name already exists.*cannot be saved/i);
  });

  it("一覧から変更する接続名が空なら入力を求め、長すぎれば上限の字数を表示する", async () => {
    const user = userEvent.setup();
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Actions for bastion" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Rename bastion" }));
    await user.clear(dialog.getByLabelText("Rename alias"));
    await user.click(dialog.getByRole("button", { name: "Rename" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Enter a connection name.");

    await user.type(dialog.getByLabelText("Rename alias"), "a".repeat(maxAliasLength + 1));
    expect(dialog.getByRole("alert")).toHaveTextContent(`A name is up to ${maxAliasLength} characters.`);
    expect(configApi.save).not.toHaveBeenCalled();
  });

  it("複製の名前が上限を超えて断られると、その名前と上限の字数を表示する", async () => {
    const user = userEvent.setup();
    const alias = "a".repeat(maxAliasLength);
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      hosts: [{ ...overview.hosts[0]!, identity: { path: "config", alias }, patterns: [alias] }],
    });
    vi.mocked(configApi.file).mockResolvedValue({ ...detail.file, contents: `Host ${alias}\n` });
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("invalid_request", 400, {
      code: "invalid_request",
      message: "request rejected",
    }));
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: `Actions for ${alias}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      `This connection cannot be duplicated as ${alias}-copy. A name is up to ${maxAliasLength} characters.`,
    );
  });

  it("uses the duplicate operation and explains an alias collision", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("alias_already_declared", 409, {
      code: "alias_already_declared",
      message: "request rejected",
    }));
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Duplicate");

    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
      kind: "duplicate",
      path: "config",
      base: "Host bastion\n\tPort 22\n",
      alias: "bastion",
      newAlias: "bastion-copy",
    }));
    expect(await screen.findByText(/bastion-copy already exists.*cannot be duplicated/i)).toBeInTheDocument();

    await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Hide this notice" }));
    expect(screen.queryByText(/bastion-copy already exists/i)).not.toBeInTheDocument();
  });

  it("creates a complete connection, refreshes the tree, and opens its Basic detail without launching a terminal", async () => {
    const user = userEvent.setup();
    const createdDetail = {
      ...detail,
      form: {
        ...detail.form,
        entry: { ...detail.form.entry, identity: { path: "config", alias: "build01" }, patterns: ["build01"] },
        raw: "Host build01\n\tHostName build.example.com\n\tPort 22\n",
      },
      metadata: { identity: { path: "config", alias: "build01" } },
      effective: { ...detail.effective, alias: "build01" },
    };
    vi.mocked(configApi.createConnection).mockResolvedValue({
      transactionId: "t-create",
      identity: { path: "config", alias: "build01" },
      preview: { operation: "connection.create", diffs: [] },
    });
    vi.mocked(configApi.host).mockResolvedValue(createdDetail as never);

    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Add connection" }));
    await user.type(await screen.findByLabelText("Connection name"), "build01");
    await user.type(screen.getByLabelText("Host name or IP address"), "build.example.com");
    await user.type(await screen.findByLabelText("Connection password"), "connection-only");
    await user.click(screen.getByRole("button", { name: "Create connection" }));

    await waitFor(() => expect(configApi.createConnection).toHaveBeenCalledWith({
      alias: "build01",
      group: "",
      hostName: "build.example.com",
      authentication: { kind: "dedicated_password", password: "connection-only" },
    }));
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "build01"));
    expect(configApi.overview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("form", { name: "New connection" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Basic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "build01" })).toBeInTheDocument();
    expect(`${window.location.pathname}${window.location.search}`).toBe("/connections/servers?path=config&host=build01&panel=basic");
  });

  it("opens a new connection in the right area, not a dialog, and asks before a typed draft is dropped for another connection", async () => {
    const user = userEvent.setup();
    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Add connection" }));
    expect(await screen.findByRole("form", { name: "New connection" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Connection name"), "build01");
    await user.click(screen.getByRole("button", { name: /^bastion/ }));

    const dialog = await screen.findByRole("dialog", { name: "Discard changes" });
    expect(dialog).toHaveTextContent("Discard the new connection you are filling in?");
    await user.click(within(dialog).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "bastion"));
    expect(screen.queryByRole("form", { name: "New connection" })).not.toBeInTheDocument();
  });

  it("closes an untouched new connection without asking when another connection is opened", async () => {
    const user = userEvent.setup();
    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Add connection" }));
    await screen.findByRole("form", { name: "New connection" });
    await user.click(screen.getByRole("button", { name: /^bastion/ }));

    await waitFor(() => expect(configApi.host).toHaveBeenCalledWith("config", "bastion"));
    expect(screen.queryByRole("dialog", { name: "Discard changes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "New connection" })).not.toBeInTheDocument();
  });

  it("goes back to the list without the connection that was opened from the new connection's place", async () => {
    const user = userEvent.setup();
    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Add connection" }));
    await screen.findByRole("form", { name: "New connection" });
    await user.click(screen.getByRole("button", { name: /^bastion/ }));
    await screen.findByRole("heading", { name: "bastion" });
    act(() => window.history.back());

    // 開いて閉じた空の欄には戻らない。
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(await screen.findByRole("heading", { name: "Choose a connection" })).toBeInTheDocument();
  });

  it("goes on with the draft kept for a detour when the page is opened again, and lets it go once the form is closed", async () => {
    const user = userEvent.setup();
    const onCreationDraftChange = vi.fn();
    const draft = {
      alias: "build01", group: "", hostName: "build.example.com", user: "", port: "", proxyJump: "", vpn: "",
      authentication: "identity_file" as const, savedCredential: "", newCredential: "", keyId: "",
    };
    render(
      <RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined}
        creationDraft={draft} onCreationDraftChange={onCreationDraftChange} />,
    );

    const form = await screen.findByRole("form", { name: "New connection" });
    expect(within(form).getByLabelText("Connection name")).toHaveValue("build01");
    expect(onCreationDraftChange).not.toHaveBeenCalled();
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(onCreationDraftChange).toHaveBeenCalledWith(null);
  });

  it("shows the list for the URL of a group that is gone", async () => {
    window.history.replaceState(null, "", "/connections/servers?group=gone");
    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    expect(await screen.findByRole("button", { name: "bastion" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "gone" })).not.toBeInTheDocument();
  });

  it("goes back to the empty right area when a new connection is cancelled", async () => {
    const user = userEvent.setup();
    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: "Add connection" }));
    const form = await screen.findByRole("form", { name: "New connection" });
    await user.type(within(form).getByLabelText("Connection name"), "build01");
    await user.click(within(form).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("form", { name: "New connection" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Choose a connection" })).toBeInTheDocument();
  });

  it("replaces the URL after renaming the selected connection", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t-rename", written: ["config"], preview: { operation: "config.rename", diffs: [] },
    });
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Rename");
    await user.clear(await screen.findByLabelText("Rename alias"));
    await user.type(screen.getByLabelText("Rename alias"), "gateway");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=config&host=gateway&panel=basic",
      { replace: true },
    ));
  });

  it("replaces a renamed connection URL before refreshing its detail", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.host)
      .mockResolvedValueOnce(detail as never)
      .mockRejectedValueOnce(new Error("detail refresh failed"));
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t-rename", written: ["config"], preview: { operation: "config.rename", diffs: [] },
    });
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Rename");
    await user.clear(await screen.findByLabelText("Rename alias"));
    await user.type(screen.getByLabelText("Rename alias"), "gateway");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=config&host=gateway&panel=basic",
      { replace: true },
    ));
  });

  it("moves a host to another file with both loaded bases", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      files: [
        { file: { path: "config", absolute: "/home/tester/.ssh/config" }, editable: true, loads: 1 },
        { file: { path: "conf.d/10-home.conf", absolute: "/home/tester/.ssh/conf.d/10-home.conf" }, editable: true, loads: 1 },
      ],
    });
    vi.mocked(configApi.file).mockResolvedValue({
      file: { path: "conf.d/10-home.conf", absolute: "/home/tester/.ssh/conf.d/10-home.conf" },
      contents: "Host nas\n\tUser aida\n", digest: "digest", editable: true, exists: true,
    });
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1",
      written: ["config", "conf.d/10-home.conf"],
      preview: { operation: "config.move", diffs: [] },
    });

    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Change storage file");
    expect(screen.getByText(/Primary group controls where sshc organises the connection/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change storage file" })).toBeDisabled();
    await user.selectOptions(await screen.findByLabelText("Storage file"), "conf.d/10-home.conf");
    await user.click(screen.getByRole("button", { name: "Change storage file" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
      kind: "move",
      path: "config",
      base: "Host bastion\n\tPort 22\n",
      alias: "bastion",
      destinationPath: "conf.d/10-home.conf",
      destinationBase: "Host nas\n\tUser aida\n",
    }));
    expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=conf.d%2F10-home.conf&host=bastion&panel=basic",
      { replace: true },
    );
  });

  it("keeps the original connection selected when moving it to another file fails", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      files: [
        { file: { path: "config", absolute: "/home/tester/.ssh/config" }, editable: true, loads: 1 },
        { file: { path: "conf.d/10-home.conf", absolute: "/home/tester/.ssh/conf.d/10-home.conf" }, editable: true, loads: 1 },
      ],
    });
    vi.mocked(configApi.file).mockResolvedValue({
      file: { path: "conf.d/10-home.conf", absolute: "/home/tester/.ssh/conf.d/10-home.conf" },
      contents: "Host nas\n", digest: "digest", editable: true, exists: true,
    });
    vi.mocked(configApi.save).mockRejectedValue(new Error("move conflict"));
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Change storage file");
    await user.selectOptions(await screen.findByLabelText("Storage file"), "conf.d/10-home.conf");
    await user.click(screen.getByRole("button", { name: "Change storage file" }));

    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { name: "bastion" })).toBeInTheDocument();
    expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=config&host=bastion&panel=basic",
    );
  });

  it("deletes the selected host block without touching the rest of the file", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["config"], preview: { operation: "config.delete_hosts", diffs: [] },
    });

    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Delete…");
    await user.click(screen.getByRole("button", { name: "Delete it" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
      kind: "delete_hosts",
      hosts: [{ path: "config", alias: "bastion" }],
      bases: [{ path: "config", base: "Host bastion\n\tPort 22\n" }],
    }));
    expect(onNavigateLocation).toHaveBeenLastCalledWith("/connections/servers", { replace: true });
  });

  it("offers to undo deleting a connection, and undoing asks the engine to undo that change and reads the list again", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["config"], undoSeconds: 30, preview: { operation: "config.delete_hosts", diffs: [] },
    });
    vi.mocked(configApi.undoChange).mockResolvedValue({ transactionId: "t2", written: ["config"] });

    render(
      <WithDeletionUndo>
        <ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} onNavigateLocation={vi.fn()} />
      </WithDeletionUndo>,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Delete…");
    await user.click(screen.getByRole("button", { name: "Delete it" }));
    const notice = (await screen.findByRole("button", { name: "Undo" })).closest("[data-deletion-undo-toast]");
    expect(notice).toHaveTextContent("Deleted bastion.");
    const readsBeforeUndo = vi.mocked(configApi.overview).mock.calls.length;

    await user.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(configApi.undoChange).toHaveBeenCalledWith("t1"));
    await waitFor(() => expect(vi.mocked(configApi.overview).mock.calls.length).toBeGreaterThan(readsBeforeUndo));
    expect(await screen.findByText("Deletion undone.")).toBeInTheDocument();
  });

  describe("undoing a deletion while another connection is open", () => {
    const configFile = { path: "config", absolute: "/home/tester/.ssh/config" };
    const edge = { identity: { path: "config", alias: "edge" }, file: configFile, line: 4, patterns: ["edge"], editable: true };
    const withEdge = { ...overview, hosts: [...overview.hosts, edge] };
    const contentsWithEdge = "Host bastion\n\tPort 22\n\nHost edge\n";
    const detailWithEdge = { ...detail, file: { ...detail.file, contents: contentsWithEdge } };

    // deleteEdgeWhileBastionIsOpen は、bastion を開いたまま、一覧で edge だけを選んで消す。
    async function deleteEdgeWhileBastionIsOpen(user: ReturnType<typeof userEvent.setup>) {
      vi.mocked(configApi.overview).mockResolvedValue(withEdge);
      vi.mocked(configApi.host).mockResolvedValue(detailWithEdge as never);
      vi.mocked(configApi.file).mockResolvedValue({ ...detail.file, contents: contentsWithEdge });
      vi.mocked(configApi.save).mockResolvedValue({
        transactionId: "t1", written: ["config"], undoSeconds: 30, preview: { operation: "config.delete_hosts", diffs: [] },
      });
      vi.mocked(configApi.undoChange).mockResolvedValue({ transactionId: "t2", written: ["config"] });
      vi.mocked(configApi.updateConnection).mockResolvedValue({
        transactionId: "t3", written: ["config"], preview: { operation: "connection.update", diffs: [] },
      });
      render(
        <WithDeletionUndo>
          <ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} onNavigateLocation={vi.fn()} />
        </WithDeletionUndo>,
      );
      await user.click(await screen.findByRole("button", { name: "bastion" }));
      await screen.findByLabelText("Port");
      await user.click(screen.getByRole("button", { name: "Actions for edge" }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
      vi.mocked(configApi.overview).mockResolvedValue(overview);
      vi.mocked(configApi.host).mockResolvedValue(detail as never);
      await user.click(screen.getByRole("button", { name: "Delete it" }));
      return screen.findByRole("button", { name: "Undo" });
    }

    async function changePort(user: ReturnType<typeof userEvent.setup>, value: string) {
      const port = await screen.findByLabelText("Port");
      await waitFor(() => expect(port).toBeEnabled());
      await user.clear(port);
      await user.type(port, value);
    }

    function restoreEdge() {
      vi.mocked(configApi.overview).mockResolvedValue(withEdge);
      vi.mocked(configApi.host).mockResolvedValue(detailWithEdge as never);
    }

    it("reads the open connection again, so that it can be saved on top of the file the undo wrote", async () => {
      const user = userEvent.setup();
      const undo = await deleteEdgeWhileBastionIsOpen(user);
      restoreEdge();
      const readsBeforeUndo = vi.mocked(configApi.host).mock.calls.length;
      await user.click(undo);
      expect(await screen.findByRole("button", { name: "edge" })).toBeInTheDocument();
      await waitFor(() => expect(vi.mocked(configApi.host).mock.calls.length).toBeGreaterThan(readsBeforeUndo));

      await changePort(user, "2222");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(configApi.updateConnection).toHaveBeenCalledWith(expect.objectContaining({ base: contentsWithEdge })));
    });

    it("keeps what was typed in the open connection, and reads it again once that is discarded", async () => {
      const user = userEvent.setup();
      const undo = await deleteEdgeWhileBastionIsOpen(user);
      restoreEdge();
      await changePort(user, "2222");
      const readsBeforeUndo = vi.mocked(configApi.host).mock.calls.length;
      await user.click(undo);
      expect(await screen.findByRole("button", { name: "edge" })).toBeInTheDocument();
      expect(screen.getByLabelText("Port")).toHaveValue("2222");
      expect(configApi.host).toHaveBeenCalledTimes(readsBeforeUndo);

      await user.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(vi.mocked(configApi.host).mock.calls.length).toBeGreaterThan(readsBeforeUndo));
      await changePort(user, "2223");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(configApi.updateConnection).toHaveBeenCalledWith(expect.objectContaining({ base: contentsWithEdge })));
    });
  });

  it("follows the open connection back into the group whose deletion was undone", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    const groupOf = (name: string) => ({ name, directory: `connections/${name}`, keyDirectory: `keys/${name}`, memberCount: 0, directoryPresent: true });
    const fileIn = (group: string) => ({ path: `connections/${group}/hosts.conf`, absolute: `/home/tester/.ssh/connections/${group}/hosts.conf` });
    const entryIn = (group: string) => ({
      identity: { path: fileIn(group).path, alias: "gpu-01" }, file: fileIn(group), line: 1, patterns: ["gpu-01"], editable: true, group,
    });
    const beforeDeletion = { ...overview, hosts: [entryIn("lab")], groups: [groupOf("lab"), groupOf("home")] };
    const afterDeletion = { ...overview, hosts: [entryIn("home")], groups: [groupOf("home")] };
    vi.mocked(configApi.overview).mockResolvedValue(beforeDeletion);
    vi.mocked(configApi.host).mockImplementation(async (path, alias) => ({
      ...detail,
      form: { ...detail.form, entry: { ...detail.form.entry, identity: { path, alias }, patterns: [alias] } },
    }) as never);
    vi.mocked(configApi.deleteGroup).mockImplementation(async () => {
      vi.mocked(configApi.overview).mockResolvedValue(afterDeletion);
      return { transactionId: "t-group", written: [], undoSeconds: 30, preview: { operation: "config.group_delete", diffs: [] } };
    });
    vi.mocked(configApi.undoChange).mockImplementation(async () => {
      vi.mocked(configApi.overview).mockResolvedValue(beforeDeletion);
      return { transactionId: "t-undo", written: [] };
    });
    render(
      <WithDeletionUndo>
        <ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} onNavigateLocation={onNavigateLocation} />
      </WithDeletionUndo>,
    );
    await user.click(await screen.findByRole("button", { name: "gpu-01" }));
    await screen.findByRole("region", { name: "gpu-01" });
    await user.click(screen.getByRole("button", { name: "Actions for lab" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await user.selectOptions(screen.getByRole("combobox", { name: /connections/i }), "home");
    await user.click(screen.getByRole("button", { name: "Delete group" }));
    await waitFor(() => expect(configApi.host).toHaveBeenLastCalledWith(fileIn("home").path, "gpu-01"));

    await user.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() => expect(configApi.host).toHaveBeenLastCalledWith(fileIn("lab").path, "gpu-01"));
    expect(onNavigateLocation).toHaveBeenLastCalledWith(expect.stringContaining(encodeURIComponent(fileIn("lab").path)), { replace: true });
    expect(await screen.findByRole("region", { name: "gpu-01" })).toBeInTheDocument();
  });

  it("drops the question about deleting a connection when the browser goes back, instead of asking it about the next one opened", async () => {
    const user = userEvent.setup();
    const edgeHost = { ...overview.hosts[0], identity: { path: "config", alias: "edge" }, patterns: ["edge"], line: 4 };
    vi.mocked(configApi.overview).mockResolvedValue({ ...overview, hosts: [...overview.hosts, edgeHost] } as never);
    vi.mocked(configApi.host).mockImplementation(async (_path, alias) =>
      (alias === "edge" ? { ...detail, form: { ...detail.form, entry: edgeHost } } : detail) as never);
    render(<RoutedConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);

    await user.click(await screen.findByRole("button", { name: /^bastion/ }));
    await chooseConnectionAction(user, "bastion", "Delete…");
    expect(screen.getByRole("button", { name: "Delete it" })).toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() => expect(window.location.search).toBe(""));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete it" })).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /^edge/ }));
    expect(await screen.findByRole("region", { name: "edge" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete it" })).not.toBeInTheDocument();
  });

  it("keeps the selected host and URL when deletion fails", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.save).mockRejectedValue(new Error("delete conflict"));
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Delete…");
    await user.click(screen.getByRole("button", { name: "Delete it" }));

    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { name: "bastion" })).toBeInTheDocument();
    expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=config&host=bastion&panel=basic",
    );
  });
});

describe("taking a connection out of every group", () => {
  const grouped = {
    ...detail,
    form: { ...detail.form, entry: { ...detail.form.entry, group: "work" } },
  };

  it("sends it to the entry file, with that file's own bytes as the precondition", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.host).mockResolvedValue(grouped as never);
    vi.mocked(configApi.file).mockResolvedValue({
      file: { path: "config", absolute: "/home/tester/.ssh/config" },
      contents: "Host other\n", digest: "d", editable: true, exists: true,
    });
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.move", diffs: [] },
    });

    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: "bastion" }));
    await chooseConnectionAction(user, "bastion", "Move to group…");
    await user.selectOptions(await screen.findByLabelText("Primary group"), "");
    await user.click(screen.getByRole("button", { name: "Move to this group" }));

    await waitFor(() =>
      expect(configApi.save).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "move",
          alias: "bastion",
          destinationPath: "config",
          destinationBase: "Host other\n",
        }),
      ),
    );
  });
});

describe("dropping in the tree", () => {
  function transfer(payload: DragPayload) {
    const store = new Map<string, string>([[dragMimeType, JSON.stringify(payload)]]);
    return {
      types: [...store.keys()],
      setData: (type: string, value: string) => void store.set(type, value),
      getData: (type: string) => store.get(type) ?? "",
      effectAllowed: "move",
      dropEffect: "move",
    };
  }

  const grouped = {
    ...overview,
    hosts: [{
      identity: { path: "connections/home/nas.conf", alias: "nas" },
      file: { path: "connections/home/nas.conf", absolute: "/home/tester/.ssh/connections/home/nas.conf" },
      line: 1, patterns: ["nas"], editable: true, group: "home",
    }],
    groups: [
      {
        name: "home", directory: "connections/home", keyDirectory: "keys/home",
        memberCount: 1, directoryPresent: true,
      },
      {
        name: "work", directory: "connections/work", keyDirectory: "keys/work",
        memberCount: 0, directoryPresent: true,
      },
      {
        name: "home/eu", parent: "home", directory: "connections/home/eu", keyDirectory: "keys/home/eu",
        memberCount: 0, directoryPresent: true,
      },
    ],
    metadata: { schemaVersion: 10, presets: [{ id: "default" }], groups: [{ name: "home" }, { name: "work" }, { name: "home/eu" }] },
  };

  // homeInsideWork は、home を work の中へ移したあとの一覧である。
  const homeInsideWork = {
    ...grouped,
    hosts: [{
      ...grouped.hosts[0],
      identity: { path: "connections/work/home/nas.conf", alias: "nas" },
      file: {
        path: "connections/work/home/nas.conf",
        absolute: "/home/tester/.ssh/connections/work/home/nas.conf",
      },
      group: "work/home",
    }],
    metadata: {
      schemaVersion: 10, presets: [{ id: "default" }],
      groups: [{ name: "work" }, { name: "work/home" }, { name: "work/home/eu" }],
    },
    groups: [
      {
        name: "work", directory: "connections/work", keyDirectory: "keys/work",
        memberCount: 0, directoryPresent: true,
      },
      {
        name: "work/home", parent: "work", directory: "connections/work/home", keyDirectory: "keys/work/home",
        memberCount: 1, directoryPresent: true,
      },
      {
        name: "work/home/eu", parent: "work/home", directory: "connections/work/home/eu", keyDirectory: "keys/work/home/eu",
        memberCount: 0, directoryPresent: true,
      },
    ],
  };

  function drag(source: HTMLElement, target: HTMLElement, payload: DragPayload) {
    fireEvent.dragStart(source, { dataTransfer: transfer(payload) });
    fireEvent.dragOver(target, { dataTransfer: transfer(payload) });
    fireEvent.drop(target, { dataTransfer: transfer(payload) });
  }

  beforeEach(() => {
    vi.mocked(configApi.overview).mockResolvedValue(grouped);
    vi.mocked(configApi.file).mockResolvedValue({
      file: { path: "connections/home/nas.conf", absolute: "/x" },
      contents: "Host nas\n", digest: "d", editable: true, exists: true,
    });
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.move", diffs: [] },
    });
  });

  it("moves a direct connection into a visible child group", async () => {
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    const row = await screen.findByRole("button", { name: "nas" });

    drag(row, screen.getByRole("button", { name: "home/eu" }), {
      kind: "connection", path: "connections/home/nas.conf", alias: "nas", group: "home",
    });

    await waitFor(() =>
      expect(configApi.save).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "move", alias: "nas", destinationGroup: "home/eu" }),
      ),
    );
  });

  it("replaces the selected connection URL after dragging it into a child group", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    const moved = {
      ...grouped,
      hosts: [{
        ...grouped.hosts[0],
        identity: { path: "connections/home/eu/nas.conf", alias: "nas" },
        file: {
          path: "connections/home/eu/nas.conf",
          absolute: "/home/tester/.ssh/connections/home/eu/nas.conf",
        },
        group: "home/eu",
      }],
    };
    vi.mocked(configApi.overview)
      .mockResolvedValueOnce(grouped)
      .mockResolvedValue(moved as never);

    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );
    const row = await screen.findByRole("button", { name: "nas" });
    await user.click(row);
    drag(screen.getByRole("button", { name: "nas" }), screen.getByRole("button", { name: "home/eu" }), {
      kind: "connection", path: "connections/home/nas.conf", alias: "nas", group: "home",
    });

    await waitFor(() => expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=connections%2Fhome%2Feu%2Fnas.conf&host=nas&panel=basic",
      { replace: true },
    ));
  });

  it("moves a connection out of every group by sending it to the entry file", async () => {
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    const row = await screen.findByRole("button", { name: "nas" });

    drag(row, screen.getByRole("button", { name: "Ungrouped" }), {
      kind: "connection", path: "connections/home/nas.conf", alias: "nas", group: "home",
    });

    await waitFor(() =>
      expect(configApi.save).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "move", alias: "nas", destinationPath: "config" }),
      ),
    );
  });

  it("reads the open connection again when another connection is dragged out of the same file", async () => {
    const user = userEvent.setup();
    const sharedFile = grouped.hosts[0]!.file;
    vi.mocked(configApi.overview).mockResolvedValue({
      ...grouped,
      hosts: [
        ...grouped.hosts,
        { identity: { path: sharedFile.path, alias: "printer" }, file: sharedFile, line: 4, patterns: ["printer"], editable: true, group: "home" },
      ],
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: "nas" }));
    await waitFor(() => expect(configApi.host).toHaveBeenCalledTimes(1));

    drag(screen.getByRole("button", { name: "printer" }), screen.getByRole("button", { name: "work" }), {
      kind: "connection", path: sharedFile.path, alias: "printer", group: "home",
    });

    await waitFor(() => expect(configApi.host).toHaveBeenCalledTimes(2));
    expect(configApi.host).toHaveBeenLastCalledWith("connections/home/nas.conf", "nas");
  });

  it("reads the open connection again when a group without it is dragged into another", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.renameGroup).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.group_rename", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: "nas" }));
    await waitFor(() => expect(configApi.host).toHaveBeenCalledTimes(1));

    drag(screen.getByRole("button", { name: "work" }), screen.getByRole("button", { name: "home" }), { kind: "group", name: "work" });

    await waitFor(() => expect(configApi.host).toHaveBeenCalledTimes(2));
    expect(configApi.host).toHaveBeenLastCalledWith("connections/home/nas.conf", "nas");
  });

  it("nests a group by renaming it under its new parent", async () => {
    vi.mocked(configApi.renameGroup).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.group_rename", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    await screen.findByRole("button", { name: "nas" });
    const source = screen.getByRole("button", { name: "work" });

    drag(source, screen.getByRole("button", { name: "home" }), { kind: "group", name: "work" });

    await waitFor(() => expect(configApi.renameGroup).toHaveBeenCalledWith("work", "home/work"));
  });

  it("replaces the selected connection URL when its group is dragged", async () => {
    const user = userEvent.setup();
    const onNavigateLocation = vi.fn();
    vi.mocked(configApi.overview)
      .mockResolvedValueOnce(grouped)
      .mockResolvedValue(homeInsideWork as never);
    vi.mocked(configApi.renameGroup).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.group_rename", diffs: [] },
    });
    render(
      <ConnectionsPage onOpenLocalShell={vi.fn()}
        {...terminalSessionProps}
        onInspector={() => undefined}
        onNavigateLocation={onNavigateLocation}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "nas" }));
    drag(
      screen.getByRole("button", { name: "home" }),
      screen.getByRole("button", { name: "work" }),
      { kind: "group", name: "home" },
    );

    await waitFor(() => expect(onNavigateLocation).toHaveBeenLastCalledWith(
      "/connections/servers?path=connections%2Fwork%2Fhome%2Fnas.conf&host=nas&panel=basic",
      { replace: true },
    ));
  });

  it("keeps the list narrowed to a dragged group under its new name, instead of leaving it empty", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.overview)
      .mockResolvedValueOnce(grouped)
      .mockResolvedValue(homeInsideWork as never);
    vi.mocked(configApi.renameGroup).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.group_rename", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    const groups = within(await screen.findByRole("navigation", { name: "Groups" }));
    await user.click(groups.getByRole("button", { name: "home" }));

    drag(groups.getByRole("button", { name: "home" }), groups.getByRole("button", { name: "work" }), { kind: "group", name: "home" });

    await waitFor(() => expect(groups.getByRole("button", { name: "work/home" })).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByRole("button", { name: "nas" })).toBeInTheDocument();
  });

  it("takes a nested group back to the top level", async () => {
    vi.mocked(configApi.renameGroup).mockResolvedValue({
      transactionId: "tx", written: [], preview: { operation: "config.group_rename", diffs: [] },
    });
    render(<ConnectionsPage onOpenLocalShell={vi.fn()} {...terminalSessionProps} onInspector={() => undefined} />);
    await screen.findByRole("button", { name: "nas" });
    const source = screen.getByRole("button", { name: "home/eu" });

    drag(
      source,
      screen.getByRole("button", { name: "Ungrouped" }),
      { kind: "group", name: "home/eu" },
    );

    await waitFor(() => expect(configApi.renameGroup).toHaveBeenCalledWith("home/eu", "eu"));
  });
});
