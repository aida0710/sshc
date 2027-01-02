import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { vaultStatus } from "../testing/vaultStatus";
import type { CreateConnectionRequest, CreateConnectionResponse, Overview } from "../api/config";
import type { VPNProfile } from "../api/vpn";
import type { KeyInventoryResponse, KeysApi } from "../keys/api";
import { maxAliasLength } from "../rules/generated";
import { CreateConnectionPane } from "./CreateConnectionPane";
import type { CreateConnectionDraft, CreationPrerequisite } from "./createConnectionDraft";
import type { ConnectionSecretsApi } from "./secretsApi";

const privateKey = {
  id: "0123456789abcdef0123456789abcdef",
  relativePath: "id_work",
  kind: "private_key",
  container: "OPENSSH PRIVATE KEY",
  algorithm: "ed25519",
  keyType: "ssh-ed25519",
  bits: 256,
  encrypted: true,
  fingerprint: "SHA256:private",
  comment: "aida@laptop",
  permission: "0600",
  permissionRisk: false,
  references: [],
  notes: [],
};

const inventory: KeyInventoryResponse = {
  items: [
    privateKey,
    { ...privateKey, id: "fedcba9876543210fedcba9876543210", relativePath: "id_work.pub", kind: "public_key" },
  ],
  unreadable: [],
  agentDelegations: [],
  unresolvedReferences: [],
  agentAvailable: false,
  agentIdentities: [],
};

const groups: Overview["groups"] = [
  {
    name: "home-lab",
    directory: "connections/home-lab",
    keyDirectory: "keys/home-lab",
    settings: [{ keyword: "User", values: ["lab-admin"] }, { keyword: "Port", values: ["2202"] }],
    memberCount: 0,
    directoryPresent: true,
  },
  {
    name: "home-lab/others",
    parent: "home-lab",
    directory: "connections/home-lab/others",
    keyDirectory: "keys/home-lab/others",
    memberCount: 0,
    directoryPresent: false,
  },
];

const created: CreateConnectionResponse = {
  transactionId: "tx-create",
  identity: { path: "connections/home-lab/others/lab-node.conf", alias: "lab-node" },
  preview: { operation: "connection.create", diffs: [] },
};

type PaneOverrides = {
  createConnection?: (request: CreateConnectionRequest) => Promise<CreateConnectionResponse>;
  inventory?: KeysApi["inventory"];
  passwordVault?: ConnectionSecretsApi["passwordVault"];
  credentials?: ConnectionSecretsApi["credentials"];
  initialiseVault?: ConnectionSecretsApi["initialiseVault"];
  unlockVault?: ConnectionSecretsApi["unlockVault"];
  groups?: Overview["groups"];
  aliases?: readonly string[];
  vpnProfiles?: readonly VPNProfile[];
  initialDraft?: CreateConnectionDraft;
  onOpenPrerequisite?: (section: CreationPrerequisite, draft: CreateConnectionDraft) => void;
  onCancel?: () => void;
  onCreated?: (result: CreateConnectionResponse) => void;
  onDirtyChange?: (dirty: boolean) => void;
};

function renderPane(overrides: PaneOverrides = {}) {
  const createConnection = overrides.createConnection ?? vi.fn().mockResolvedValue(created);
  const keyInventory = overrides.inventory ?? vi.fn().mockResolvedValue(inventory);
  const passwordVault = overrides.passwordVault ?? vi.fn().mockResolvedValue(vaultStatus());
  const credentials = overrides.credentials ?? vi.fn().mockResolvedValue({
    credentials: [
      { kind: "password", name: "office", uses: ["bastion"] },
      { kind: "key_passphrase", name: "id_work", uses: ["id_work"] },
    ],
  });
  const initialiseVault = overrides.initialiseVault ?? vi.fn().mockResolvedValue(vaultStatus());
  const unlockVault = overrides.unlockVault ?? vi.fn().mockResolvedValue(vaultStatus());
  const onCancel = overrides.onCancel ?? vi.fn();
  const onCreated = overrides.onCreated ?? vi.fn();
  const onOpenPrerequisite = vi.fn(overrides.onOpenPrerequisite ?? (() => undefined));
  const onCreateGroup = vi.fn().mockResolvedValue(true);
  const onDirtyChange = overrides.onDirtyChange ?? vi.fn();

  const rendered = render(
    <CreateConnectionPane
      groups={overrides.groups ?? groups}
      aliases={overrides.aliases}
      vpnProfiles={overrides.vpnProfiles}
      initialDraft={overrides.initialDraft}
      config={{ createConnection }}
      keys={{ inventory: keyInventory }}
      secrets={{ passwordVault, credentials, initialiseVault, unlockVault }}
      onCancel={onCancel}
      onCreated={onCreated}
      onOpenPrerequisite={onOpenPrerequisite}
      onCreateGroup={onCreateGroup}
      onDirtyChange={onDirtyChange}
    />,
  );
  return {
    createConnection, keyInventory, passwordVault, credentials, initialiseVault, unlockVault,
    onCancel, onCreated, onOpenPrerequisite, onCreateGroup, onDirtyChange,
    unmount: rendered.unmount,
  };
}

async function chooseAuthentication(user: ReturnType<typeof userEvent.setup>, name: string) {
  const method = await screen.findByLabelText("Authentication method");
  await waitFor(() => expect(method).toBeEnabled());
  await user.selectOptions(method, screen.getByRole("option", { name }));
}

async function fillConnection(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Connection name"), "lab-node");
  await user.selectOptions(screen.getByLabelText("Group"), "home-lab/others");
  await user.type(screen.getByLabelText("Host name or IP address"), "2001:db8::1");
  await user.type(screen.getByLabelText("User"), "root");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CreateConnectionPane", () => {
  it("is a form in the page rather than a dialog, focuses the name, and lists an empty nested declared group", async () => {
    renderPane();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "New connection" })).toBeInTheDocument();
    expect(screen.getByLabelText("Connection name")).toHaveFocus();
    expect(screen.getByLabelText("Group")).toHaveDisplayValue("No group");
    expect(screen.getByRole("option", { name: "home-lab/others" })).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toHaveValue("");
    expect(screen.getByLabelText("Port")).toHaveAttribute("placeholder", "22");
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Authentication method")).toHaveDisplayValue("SSH private key");
  });

  it("shows the chosen group's defaults, inherited from its parent, in the empty fields", async () => {
    const user = userEvent.setup();
    renderPane();
    await user.selectOptions(screen.getByLabelText("Group"), "home-lab/others");

    expect(screen.getByLabelText("User")).toHaveAttribute("placeholder", "lab-admin");
    expect(screen.getByLabelText("Port")).toHaveAttribute("placeholder", "2202");
    expect(screen.getByText("Empty fields use the defaults of group home-lab/others.")).toBeInTheDocument();
  });

  it("tells the page it has a draft once something is typed", async () => {
    const user = userEvent.setup();
    const harness = renderPane();
    await waitFor(() => expect(harness.onDirtyChange).toHaveBeenLastCalledWith(false));
    await user.type(screen.getByLabelText("Connection name"), "l");
    expect(harness.onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("submits blank Port without launching anything and clears its dedicated password on success", async () => {
    const user = userEvent.setup();
    const harness = renderPane();
    await fillConnection(user);
    await chooseAuthentication(user, "Password for this connection");
    await user.type(screen.getByLabelText("Connection password"), "connection-only");

    await user.click(screen.getByRole("button", { name: "Create connection" }));

    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith({
      alias: "lab-node",
      group: "home-lab/others",
      hostName: "2001:db8::1",
      user: "root",
      authentication: { kind: "dedicated_password", password: "connection-only" },
    }));
    expect(harness.onCreated).toHaveBeenCalledWith(created);
    expect(screen.getByLabelText("Connection password")).toHaveValue("");
  });

  it("refuses a port with a character that is not a digit, instead of creating the connection without it", async () => {
    const user = userEvent.setup();
    renderPane();
    await fillConnection(user);
    await chooseAuthentication(user, "Enter when connecting");
    expect(screen.getByRole("button", { name: "Create connection" })).toBeEnabled();

    await user.type(screen.getByLabelText("Port"), "22e");

    expect(screen.getByLabelText("Port")).toHaveValue("22e");
    expect(screen.getByText("Port must be a whole number from 1 to 65535.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create connection" })).toBeDisabled();
  });

  it("supports saved, new shared, and private-key authentication without showing key passphrases or public keys", async () => {
    const user = userEvent.setup();
    const harness = renderPane();
    await fillConnection(user);

    await chooseAuthentication(user, "Saved password");
    expect(await screen.findByRole("option", { name: "office" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "id_work" })).not.toBeInTheDocument();

    await chooseAuthentication(user, "New saved password");
    await user.type(screen.getByLabelText("Saved password name"), "lab-shared");
    await user.type(screen.getByLabelText("New password"), "shared-secret");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({
      authentication: { kind: "new_shared_password", credential: "lab-shared", password: "shared-secret" },
    })));

    await chooseAuthentication(user, "SSH private key");
    expect(screen.getByRole("option", { name: /id_work/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /id_work\.pub/ })).not.toBeInTheDocument();
  });

  it("双方向制御文字のある保存名では作成せず、理由を欄の下にだけ出す", async () => {
    const user = userEvent.setup();
    renderPane();
    await fillConnection(user);
    await chooseAuthentication(user, "New saved password");
    await user.type(screen.getByLabelText("New password"), "shared-secret");
    const name = screen.getByLabelText("Saved password name");

    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(screen.getByRole("button", { name: "Create connection" })).toBeDisabled();
    expect(screen.queryByText(/to continue\.$/)).toBeNull();

    await chooseAuthentication(user, "Enter when connecting");
    expect(screen.getByRole("button", { name: "Create connection" })).toBeEnabled();
  });

  it("can initialise or unlock the vault before creation", async () => {
    const user = userEvent.setup();
    const missing = renderPane({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ exists: false, unlocked: false })),
    });
    await chooseAuthentication(user, "Password for this connection");
    await user.type(await screen.findByLabelText("Master password"), "a long master password");
    await user.type(screen.getByLabelText("Confirm master password"), "a long master");
    expect(screen.getByLabelText("Confirm master password")).toHaveAccessibleDescription("The passwords do not match.");
    await user.type(screen.getByLabelText("Confirm master password"), " password");
    await user.click(screen.getByRole("button", { name: "Create encrypted vault" }));
    await waitFor(() => expect(missing.initialiseVault).toHaveBeenCalledWith("a long master password"));

    missing.unmount();
    const locked = renderPane({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
    });
    await chooseAuthentication(user, "Password for this connection");
    await user.type(await screen.findByLabelText("Master password"), "the master password");
    await user.click(screen.getByRole("button", { name: "Unlock vault" }));
    await waitFor(() => expect(locked.unlockVault).toHaveBeenCalledWith("the master password"));
  });

  it("マスターパスワードの欄でEnterを押すとVaultのロックを解除し、解除中にもう一度押しても、2回目は始めない", async () => {
    const user = userEvent.setup();
    const harness = renderPane({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
      unlockVault: vi.fn(() => new Promise<never>(() => undefined)),
    });
    await chooseAuthentication(user, "Password for this connection");

    await user.type(await screen.findByLabelText("Master password"), "the master password{Enter}{Enter}");

    expect(harness.unlockVault).toHaveBeenCalledExactlyOnceWith("the master password");
  });

  it("Vaultを作成する欄でEnterを押すと、2つのパスワードが一致しているときだけVaultを作成する", async () => {
    const user = userEvent.setup();
    const harness = renderPane({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ exists: false, unlocked: false })),
    });
    await chooseAuthentication(user, "Password for this connection");

    await user.type(await screen.findByLabelText("Master password"), "a long master password{Enter}");
    expect(harness.initialiseVault).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Confirm master password"), "a long master password{Enter}");
    expect(harness.initialiseVault).toHaveBeenCalledExactlyOnceWith("a long master password");
  });

  it("names a private key in the choices as the editor does, by its file alone", async () => {
    const user = userEvent.setup();
    renderPane({
      inventory: vi.fn().mockResolvedValue({ ...inventory, items: [{ ...privateKey, relativePath: "keys/work/deploy_ed25519" }] }),
    });
    await chooseAuthentication(user, "SSH private key");
    expect(await screen.findByRole("option", { name: "work/deploy_ed25519" })).toBeInTheDocument();
  });

  it("starts without any key when there are several, and writes none unless one is chosen", async () => {
    const user = userEvent.setup();
    const otherKey = { ...privateKey, id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", relativePath: "id_automation" };
    const harness = renderPane({
      inventory: vi.fn().mockResolvedValue({ ...inventory, items: [otherKey, privateKey] }),
    });
    await fillConnection(user);
    const keyChoice = await screen.findByLabelText("SSH private key");
    expect(within(keyChoice).getByRole<HTMLOptionElement>("option", { name: "SSH agent or inherited keys" }).selected).toBe(true);

    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenLastCalledWith(expect.objectContaining({
      authentication: { kind: "ask_on_connect" },
    })));

    await user.selectOptions(keyChoice, privateKey.id);
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenLastCalledWith(expect.objectContaining({
      authentication: { kind: "identity_file", keyId: privateKey.id },
    })));
  });

  it("allows private-key creation while the password vault is locked", async () => {
    const user = userEvent.setup();
    const harness = renderPane({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
    });
    await fillConnection(user);
    await chooseAuthentication(user, "SSH private key");
    await user.click(screen.getByRole("button", { name: "Create connection" }));

    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({
      authentication: { kind: "identity_file", keyId: privateKey.id },
    })));
    expect(harness.unlockVault).not.toHaveBeenCalled();
  });

  it("shows inline validation and a server problem and keeps the typed password for the retry", async () => {
    const user = userEvent.setup();
    const createConnection = vi.fn().mockRejectedValue(new Error("rejected"));
    renderPane({ createConnection });
    await chooseAuthentication(user, "Password for this connection");
    await user.type(screen.getByLabelText("Connection name"), "bad name");
    await user.tab();
    const problem = screen.getByText("Connection name: Use letters, numbers, dot, dash, or underscore; start with a letter or number.");
    // 文は欄の並びの下に出し、欄はそれを説明として指し、誤りの印を持つ（index.css が枠を赤にする）。
    expect(screen.getByLabelText("Connection name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Connection name")).toHaveAccessibleDescription(problem.textContent ?? "");

    await user.clear(screen.getByLabelText("Connection name"));
    await user.type(screen.getByLabelText("Connection name"), "good-name");
    await user.type(screen.getByLabelText("Host name or IP address"), "host.example");
    await user.type(screen.getByLabelText("Connection password"), "kept-for-retry");
    await user.click(screen.getByRole("button", { name: "Create connection" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The connection could not be created");
    expect(screen.getByLabelText("Connection password")).toHaveValue("kept-for-retry");

    await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Hide this notice" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Connection password")).toHaveValue("kept-for-retry");
  });

  it("上限を超えた接続名には、使用できる文字ではなく上限の字数を表示する", async () => {
    const user = userEvent.setup();
    renderPane();
    const tooLong = `Connection name: A name is up to ${maxAliasLength} characters.`;
    await user.type(await screen.findByLabelText("Connection name"), "a".repeat(maxAliasLength));
    await user.tab();
    expect(screen.queryByText(tooLong)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Connection name"), "a");
    expect(screen.getByText(tooLong)).toBeInTheDocument();
    expect(screen.queryByText(/start with a letter or number/)).not.toBeInTheDocument();
  });

  it("keeps the master password after a refused unlock so it can be corrected in place", async () => {
    const user = userEvent.setup();
    const harness = renderPane({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
      unlockVault: vi.fn().mockRejectedValue(new Error("wrong passphrase")),
    });
    await chooseAuthentication(user, "Password for this connection");
    await user.type(await screen.findByLabelText("Master password"), "a mistyped master");
    await user.click(screen.getByRole("button", { name: "Unlock vault" }));

    await waitFor(() => expect(harness.unlockVault).toHaveBeenCalledWith("a mistyped master"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Master password")).toHaveValue("a mistyped master");
  });

  it("clears secrets on Cancel", async () => {
    const user = userEvent.setup();
    const cancel = renderPane();
    await chooseAuthentication(user, "Password for this connection");
    await user.type(await screen.findByLabelText("Connection password"), "cancel-secret");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel.onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Connection password")).toHaveValue("");
  });

  it("opens the key screen with a resumable draft but never copies passwords into it", async () => {
    const user = userEvent.setup();
    const noKeys: KeyInventoryResponse = { ...inventory, items: [] };
    const harness = renderPane({
      groups: [],
      inventory: vi.fn().mockResolvedValue(noKeys),
    });

    await user.type(screen.getByLabelText("Connection name"), "lab-node");
    await user.type(screen.getByLabelText("Host name or IP address"), "host.example");
    await user.type(await screen.findByLabelText("Connection password"), "must-not-leave-the-form");
    await chooseAuthentication(user, "SSH private key");
    expect(screen.getByRole("option", { name: "No private keys available" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create a private key" }));

    expect(harness.onOpenPrerequisite).toHaveBeenCalledWith("Keys", expect.objectContaining({
      alias: "lab-node",
      hostName: "host.example",
      authentication: "identity_file",
    }));
    expect(JSON.stringify(harness.onOpenPrerequisite.mock.calls[0])).not.toContain("must-not-leave-the-form");
  });

  it("creates a group in place and chooses it, keeping what was typed", async () => {
    const user = userEvent.setup();
    const props = {
      config: { createConnection: vi.fn() },
      keys: { inventory: vi.fn().mockResolvedValue(inventory) },
      secrets: { passwordVault: vi.fn().mockResolvedValue(vaultStatus()), credentials: vi.fn().mockResolvedValue({ credentials: [] }), initialiseVault: vi.fn(), unlockVault: vi.fn() },
      onCancel: vi.fn(),
      onCreated: vi.fn(),
    };
    const withLab = [...groups, { ...groups[1]!, name: "lab", directory: "connections/lab", keyDirectory: "keys/lab", memberCount: 0 }];
    // The page reads the groups again after saving, so the new group is in the list when creation answers.
    const onCreateGroup = vi.fn(async () => {
      rendered.rerender(<CreateConnectionPane groups={withLab} onCreateGroup={onCreateGroup} {...props} />);
      return true;
    });
    const rendered = render(<CreateConnectionPane groups={groups} onCreateGroup={onCreateGroup} {...props} />);

    await user.type(screen.getByLabelText("Connection name"), "lab-node");
    await user.click(screen.getByRole("button", { name: "New group" }));
    await user.type(screen.getByLabelText("Name of the new group"), "lab/x");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("cannot contain “/”");
    expect(onCreateGroup).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("Name of the new group")).toBeNull();
    expect(props.onCancel).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "New group" }));
    await user.type(screen.getByLabelText("Name of the new group"), "lab{Enter}");
    expect(onCreateGroup).toHaveBeenCalledWith("lab");
    expect(props.config.createConnection).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByLabelText("Group")).toHaveValue("lab"));
    expect(screen.queryByLabelText("Name of the new group")).toBeNull();
    expect(screen.getByLabelText("Connection name")).toHaveValue("lab-node");
  });

  it("接続先を作りながらグループを作る欄では、作成のボタンを、キャンセルより右に置く", async () => {
    const user = userEvent.setup();
    renderPane();
    await user.click(screen.getByRole("button", { name: "New group" }));

    const buttons = screen.getByLabelText("Name of the new group").parentElement!;
    expect(within(buttons).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Create"]);
  });

  it("names a connection after its host when the name stays empty", async () => {
    const user = userEvent.setup();
    const harness = renderPane({ aliases: ["10-0-0-5"] });
    await chooseAuthentication(user, "SSH private key");
    const name = screen.getByLabelText("Connection name");
    await user.type(screen.getByLabelText("Host name or IP address"), "10.0.0.5");
    expect(name).toHaveValue("");
    expect(name).toHaveAttribute("placeholder", "10-0-0-5-2");

    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({ alias: "10-0-0-5-2" })));
  });

  it("keeps the name that was typed, and offers none until there is a host name", async () => {
    const user = userEvent.setup();
    const harness = renderPane();
    await chooseAuthentication(user, "SSH private key");
    expect(screen.getByRole("button", { name: "Create connection" })).toBeDisabled();
    expect(screen.getByLabelText("Connection name")).toHaveAttribute("placeholder", "");

    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    expect(screen.getByLabelText("Connection name")).toHaveAttribute("placeholder", "web");
    await user.type(screen.getByLabelText("Connection name"), "front");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({ alias: "front" })));
  });

  it("asks for no password and no Vault when the password is typed on connecting", async () => {
    const user = userEvent.setup();
    const harness = renderPane({ passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })) });
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    await chooseAuthentication(user, "Enter when connecting");

    expect(screen.queryByLabelText("Master password")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Connection password")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({
      alias: "web",
      authentication: { kind: "ask_on_connect" },
    })));
  });

  it("connects directly unless another connection is chosen to go through", async () => {
    const user = userEvent.setup();
    const harness = renderPane({ aliases: ["bastion", "web"] });
    await chooseAuthentication(user, "SSH private key");
    const jump = screen.getByLabelText("Connect through");
    expect(jump).toHaveDisplayValue("None (connect directly)");
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    // The name it would get is taken by another, so that other is still offered; its own name never is.
    await user.type(screen.getByLabelText("Connection name"), "web");
    expect(screen.queryByRole("option", { name: "web" })).not.toBeInTheDocument();

    await user.selectOptions(jump, "bastion");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({ proxyJump: "bastion" })));
  });

  it("writes no jump by default, so a group's jump is inherited, and can opt out of it", async () => {
    const user = userEvent.setup();
    const withJump: Overview["groups"] = [{
      ...groups[0]!, settings: [{ keyword: "ProxyJump", values: ["bastion"] }],
    }];
    const harness = renderPane({ groups: withJump, aliases: ["bastion"] });
    await chooseAuthentication(user, "SSH private key");
    await user.selectOptions(screen.getByLabelText("Group"), "home-lab");
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");

    const jump = screen.getByLabelText("Connect through");
    expect(jump).toHaveDisplayValue("Default (bastion)");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledOnce());
    expect(harness.createConnection).toHaveBeenCalledWith(expect.not.objectContaining({ proxyJump: expect.anything() }));

    await user.selectOptions(jump, "None (connect directly)");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenLastCalledWith(expect.objectContaining({ proxyJump: "none" })));

    // "none" is an answer to the group's jump: without a group there is nothing to opt out of, and nothing is written.
    await user.selectOptions(screen.getByLabelText("Group"), "No group");
    expect(jump).toHaveDisplayValue("None (connect directly)");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledTimes(3));
    expect(harness.createConnection).toHaveBeenLastCalledWith(expect.not.objectContaining({ proxyJump: expect.anything() }));
  });

  it("does not send a connection to go through that the selection no longer offers", async () => {
    const user = userEvent.setup();
    const harness = renderPane({ aliases: ["bastion"] });
    await chooseAuthentication(user, "SSH private key");
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    await user.selectOptions(screen.getByLabelText("Connect through"), "bastion");
    await user.type(screen.getByLabelText("Connection name"), "bastion");
    expect(screen.getByLabelText("Connect through")).toHaveDisplayValue("None (connect directly)");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledOnce());
    expect(harness.createConnection).toHaveBeenCalledWith(expect.not.objectContaining({ proxyJump: expect.anything() }));
  });

  it("keeps a typed destination while it passes through the name of the new connection", async () => {
    const user = userEvent.setup();
    const harness = renderPane({ aliases: ["bastion"] });
    await chooseAuthentication(user, "SSH private key");
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    await user.type(screen.getByLabelText("Connection name"), "pelican");
    await user.selectOptions(screen.getByLabelText("Connect through"), "Other (type it)");
    const typed = screen.getByLabelText("Connect through (typed)");
    await user.type(typed, "pelican-gw");
    expect(typed).toHaveValue("pelican-gw");

    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({ proxyJump: "pelican-gw" })));
  });

  it("lists each connection to go through once, by name and number", async () => {
    renderPane({ aliases: ["web-10", "web-2", "bastion", "web-2"] });
    const options = await screen.findAllByRole("option", { name: /^(web-\d+|bastion)$/ });
    expect(options.map((option) => option.textContent)).toEqual(["bastion", "web-2", "web-10"]);
  });

  it("says when a connection cannot go through what was typed", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("proxy_jump_invalid", 422, { code: "proxy_jump_invalid", message: "refused" });
    renderPane({ aliases: ["bastion"], createConnection: vi.fn().mockRejectedValue(refusal) });
    await chooseAuthentication(user, "SSH private key");
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    await user.selectOptions(screen.getByLabelText("Connect through"), "bastion");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check how the jump host is written.");
  });

  it("says that the configuration does not settle one destination", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("alias_unresolvable", 422, { code: "alias_unresolvable", message: "refused" });
    renderPane({ createConnection: vi.fn().mockRejectedValue(refusal) });
    await chooseAuthentication(user, "SSH private key");
    await user.type(screen.getByLabelText("Host name or IP address"), "web.example.com");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("such as Match exec");
  });

  it("行き先の確認をキャンセルすると、作っていないことを伝え、入力を残す", async () => {
    const user = userEvent.setup();
    const refusal = new ApiError("authentication_routes_changed", 409, { code: "authentication_routes_changed", message: "refused" });
    renderPane({ createConnection: vi.fn().mockRejectedValue(refusal) });
    await chooseAuthentication(user, "SSH private key");
    await user.type(screen.getByLabelText("Host name or IP address"), "relay.example");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You cancelled the destination check, so nothing was saved.");
    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("relay.example");
  });

  it("takes a destination that is not a saved connection, and a VPN profile, in the same request", async () => {
    const user = userEvent.setup();
    const harness = renderPane({ aliases: ["bastion"], vpnProfiles: [{ name: "office", backend: "wireguard", wireguard: { servers: ["vpn.example.jp"] } }] });
    await chooseAuthentication(user, "SSH private key");
    await user.type(screen.getByLabelText("Host name or IP address"), "10.9.9.1");
    await user.selectOptions(screen.getByLabelText("Connect through"), "Other (type it)");
    await user.type(screen.getByLabelText("Connect through (typed)"), "ops@gateway.example:2222");
    await user.selectOptions(screen.getByLabelText("VPN"), "office");
    await user.click(screen.getByRole("button", { name: "Create connection" }));
    await waitFor(() => expect(harness.createConnection).toHaveBeenCalledWith(expect.objectContaining({ proxyJump: "ops@gateway.example:2222", vpn: "office" })));
  });

  it("restores a safe draft and explains why creation is disabled", async () => {
    renderPane({
      aliases: ["bastion"],
      initialDraft: {
        alias: "lab-node",
        group: "home-lab/others",
        hostName: "host.example",
        user: "root",
        port: "2202",
        proxyJump: "bastion",
        vpn: "",
        authentication: "dedicated_password",
        savedCredential: "office",
        newCredential: "",
        keyId: "",
      },
    });

    expect(screen.getByLabelText("Connection name")).toHaveValue("lab-node");
    expect(screen.getByLabelText("Group")).toHaveValue("home-lab/others");
    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("host.example");
    expect(screen.getByLabelText("User")).toHaveValue("root");
    expect(screen.getByLabelText("Port")).toHaveValue("2202");
    expect(screen.getByLabelText("Connect through")).toHaveValue("bastion");
    expect(await screen.findByText("Enter a connection password to continue.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create connection" })).toBeDisabled();
  });
});
