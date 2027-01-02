import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vaultStatus } from "../testing/vaultStatus";
import type { HostDetail, UpdateConnectionRequest } from "../api/config";
import type { Problem } from "../api/client";
import type { VPNProfile } from "../api/vpn";
import type { KeyInventoryResponse, KeysApi } from "../keys/api";
import { holdDraftsForLock, releaseHeldDrafts } from "../routing/draftsAcrossLock";
import { ConnectionBasicForm } from "./ConnectionBasicForm";
import { LanguageProvider, useLanguage } from "../i18n/context";
import type { ConnectionSavedState } from "./connectionSavedState";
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
  fingerprint: "SHA256:work",
  comment: "work",
  permission: "0600",
  permissionRisk: false,
  references: [],
  notes: [],
};

const secondKey = {
  ...privateKey,
  id: "fedcba9876543210fedcba9876543210",
  relativePath: "keys/home/id_home",
  fingerprint: "SHA256:home",
};

const unencryptedKey = {
  ...privateKey,
  id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  relativePath: "id_plain",
  encrypted: false,
  fingerprint: "SHA256:plain",
};

const inventory: KeyInventoryResponse = {
  items: [privateKey, secondKey, unencryptedKey],
  unreadable: [],
  agentDelegations: [],
  unresolvedReferences: [],
  agentAvailable: false,
  agentIdentities: [],
};

function buildDetail(fields: HostDetail["form"]["fields"] = []): HostDetail {
  return {
    form: {
      entry: {
        identity: { path: "connections/work/edge.conf", alias: "edge" },
        file: { path: "connections/work/edge.conf", absolute: "/home/tester/.ssh/connections/work/edge.conf" },
        line: 1,
        patterns: ["edge"],
        editable: true,
      },
      fields,
      raw: "Host edge\n",
      comment: "",
      commentLines: 0,
    },
    metadata: { identity: { path: "connections/work/edge.conf", alias: "edge" } },
    effective: {
      alias: "edge",

      entries: [
        { keyword: "HostName", values: ["inherited.example"], source: { path: "config", line: 8 } },
        { keyword: "User", values: ["deploy"], source: { path: "connections/work/defaults.conf", line: 3 } },
      ],
    },
    file: {
      file: { path: "connections/work/edge.conf", absolute: "/home/tester/.ssh/connections/work/edge.conf" },
      contents: "Host edge\n",
      digest: "digest",
      editable: true,
      exists: true,
    },
  };
}

type HarnessOverrides = {
  detail?: HostDetail;
  onSave?: (request: UpdateConnectionRequest) => Promise<void>;
  passwordVault?: ConnectionSecretsApi["passwordVault"];
  credentials?: ConnectionSecretsApi["credentials"];
  passwordEligibility?: ConnectionSecretsApi["passwordEligibility"];
  initialiseVault?: ConnectionSecretsApi["initialiseVault"];
  unlockVault?: ConnectionSecretsApi["unlockVault"];
  inventory?: KeysApi["inventory"];
  problem?: Problem | null;
  preferredKey?: { privateKeyId: string; privateRelativePath: string } | null;
  onPreferredKeyApplied?: () => void;
  savedState?: ConnectionSavedState;
  vpnProfiles?: VPNProfile[];
  savedAliases?: string[];
  groupJump?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onDiscardReady?: (discard: (() => void) | null) => void;
  disabled?: boolean;
  wrapper?: ComponentType<{ children: ReactNode }>;
};

function renderForm(overrides: HarnessOverrides = {}) {
  const onSave = overrides.onSave ?? vi.fn().mockResolvedValue(undefined);
  const passwordVault = overrides.passwordVault ?? vi.fn().mockResolvedValue(vaultStatus());
  const credentials = overrides.credentials ?? vi.fn().mockResolvedValue({
    credentials: [
      { kind: "password", name: "office", uses: ["bastion"] },
      { kind: "key_passphrase", name: "id_work", uses: ["id_work"] },
    ],
  });
  const passwordEligibility = overrides.passwordEligibility ?? vi.fn().mockResolvedValue({
    alias: "edge", storable: true, blockers: [], warnings: [],
  });
  const initialiseVault = overrides.initialiseVault ?? vi.fn().mockResolvedValue(vaultStatus());
  const unlockVault = overrides.unlockVault ?? vi.fn().mockResolvedValue(vaultStatus());
  const keyInventory = overrides.inventory ?? vi.fn().mockResolvedValue(inventory);

  const rendered = render(
    <ConnectionBasicForm
      detail={overrides.detail ?? buildDetail()}
      problem={overrides.problem ?? null}
      onSave={onSave}
      keys={{ inventory: keyInventory }}
      secrets={{
        passwordVault, credentials, passwordEligibility, initialiseVault, unlockVault,
      }}
      preferredKey={overrides.preferredKey}
      onPreferredKeyApplied={overrides.onPreferredKeyApplied}
      savedState={overrides.savedState}
      vpnProfiles={overrides.vpnProfiles}
      savedAliases={overrides.savedAliases}
      groupJump={overrides.groupJump}
      onDirtyChange={overrides.onDirtyChange}
      onDiscardReady={overrides.onDiscardReady}
      disabled={overrides.disabled}
    />,
    overrides.wrapper === undefined ? {} : { wrapper: overrides.wrapper },
  );
  return {
    ...rendered,
    onSave,
    passwordVault,
    credentials,
    passwordEligibility,
    initialiseVault,
    unlockVault,
    keyInventory,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("ConnectionBasicForm", () => {
  it("takes no typing while the changes are being saved, so that reading them back drops nothing", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    renderForm({ onSave: () => new Promise((resolve) => { finish = resolve; }) });
    const port = await screen.findByLabelText("Port");
    await user.type(port, "2222");
    await user.click(await screen.findByRole("button", { name: "Save" }));

    expect(port).toBeDisabled();
    await act(async () => finish());
    expect(port).toBeEnabled();
  });

  describe("a draft kept while the vault was locked", () => {
    afterEach(releaseHeldDrafts);
    const identityFile: HostDetail["form"]["fields"][number] = { keyword: "IdentityFile", values: ["~/.ssh/id_work"], line: 2, category: "basic", editable: true };

    async function typePortThenLock(overrides: HarnessOverrides) {
      const { unmount } = renderForm(overrides);
      await userEvent.type(await screen.findByLabelText("Port"), "2222");
      holdDraftsForLock();
      unmount();
    }

    it("keeps the chosen key when the key list arrives after unlocking", async () => {
      const user = userEvent.setup();
      const first = renderForm();
      await screen.findByRole("option", { name: /id_home/ });
      await user.selectOptions(screen.getByLabelText("SSH private key"), secondKey.id);
      holdDraftsForLock();
      first.unmount();

      const { onSave } = renderForm();
      await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(secondKey.id));
      await user.click(await screen.findByRole("button", { name: "Save" }));

      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ identityFile: { action: "set", keyId: secondKey.id } }));
    });

    it("leaves the key as it is when the key list could not be read before the lock", async () => {
      const detail = buildDetail([identityFile]);
      await typePortThenLock({ detail, inventory: vi.fn().mockRejectedValue(new Error("unreadable")) });

      const { onSave } = renderForm({ detail });
      await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(privateKey.id));
      await userEvent.click(await screen.findByRole("button", { name: "Save" }));

      const request = vi.mocked(onSave).mock.calls[0]![0];
      expect(request.port).toEqual({ action: "set", value: 2222 });
      expect(request.identityFile).toBeUndefined();
    });

    it("goes back to the saved key when the chosen one is gone after unlocking", async () => {
      const user = userEvent.setup();
      const detail = buildDetail([identityFile]);
      const first = renderForm({ detail });
      await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(privateKey.id));
      await user.selectOptions(screen.getByLabelText("SSH private key"), secondKey.id);
      holdDraftsForLock();
      first.unmount();

      renderForm({ detail, inventory: vi.fn().mockResolvedValue({ ...inventory, items: [privateKey] }) });

      await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(privateKey.id));
    });
  });

  describe("the connection it goes through", () => {
    const savedAliases = ["edge", "bastion", "gateway"];
    const jump = (value: string): HostDetail["form"]["fields"][number] => ({ keyword: "ProxyJump", values: [value], line: 2, category: "jump", editable: true });
    const inherited = (value: string) => {
      const detail = buildDetail();
      return { ...detail, effective: { ...detail.effective, entries: [{ keyword: "ProxyJump", values: [value], source: { path: "groups.sshc.conf", line: 3 } }] } } as HostDetail;
    };
    const saveJump = async (user: ReturnType<typeof userEvent.setup>, choice: string) => {
      await user.selectOptions(await screen.findByLabelText("Connect through"), choice);
      await user.click(await screen.findByRole("button", { name: "Save" }));
    };

    it("is chosen among the other saved connections, beside the destination", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ savedAliases });
      const field = await screen.findByLabelText("Connect through");
      expect(within(field).getAllByRole("option").map((option) => option.textContent)).toEqual(["None (connect directly)", "bastion", "gateway", "Other (type it)"]);
      await saveJump(user, "bastion");
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ proxyJump: { action: "set", value: "bastion" } })));
    });

    it("goes back to the list when a typed destination is discarded", async () => {
      const user = userEvent.setup();
      renderForm({ savedAliases, detail: buildDetail([jump("bastion")]) });
      const field = await screen.findByLabelText("Connect through");
      await user.selectOptions(field, "Other (type it)");
      const typed = screen.getByLabelText("Connect through (typed)");
      await user.clear(typed);
      await user.type(typed, "ops@mirage:2222");
      await user.click(await screen.findByRole("button", { name: "Discard changes" }));

      expect(screen.getByLabelText("Connect through")).toHaveDisplayValue("bastion");
      expect(screen.queryByLabelText("Connect through (typed)")).not.toBeInTheDocument();
    });

    it("goes back to what the group says, naming it", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ savedAliases, detail: buildDetail([jump("bastion")]), groupJump: "gateway" });
      expect(await screen.findByLabelText("Connect through")).toHaveValue("bastion");
      await saveJump(user, "Default (gateway)");
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ proxyJump: { action: "inherit" } })));
    });

    it("connects directly against an inherited jump host only when that is chosen", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ savedAliases, detail: inherited("bastion") });
      expect(await screen.findByLabelText("Connect through")).toHaveDisplayValue("Default (bastion)");
      await saveJump(user, "None (connect directly)");
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ proxyJump: { action: "set", value: "none" } })));
    });

    it("notes a jump host that names no saved connection, as a rename or deletion elsewhere can leave it", async () => {
      renderForm({ savedAliases, detail: buildDetail([jump("retired")]) });
      expect(await screen.findByLabelText("Connect through (typed)")).toHaveValue("retired");
      expect(screen.getByText(/retired is not a saved connection/)).toBeVisible();
    });

    it("keeps several jump hosts as they are written when something else is saved", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ savedAliases, detail: buildDetail([jump("bastion,ops@gateway.example:2222")]) });
      expect(await screen.findByLabelText("Connect through (typed)")).toHaveValue("bastion,ops@gateway.example:2222");
      await user.type(screen.getByLabelText("User"), "x");
      await user.click(await screen.findByRole("button", { name: "Save" }));
      await waitFor(() => expect(onSave).toHaveBeenCalled());
      expect(vi.mocked(onSave).mock.calls[0]![0]).not.toHaveProperty("proxyJump");
    });

    it("leaves a jump host written twice to the other settings", async () => {
      renderForm({ savedAliases, detail: buildDetail([jump("bastion"), { ...jump("gateway"), line: 3, duplicate: true }]) });
      expect(await screen.findByLabelText("Connect through")).toBeDisabled();
    });
  });

  describe("the VPN the connection goes through", () => {
    // vpnProfile は、WireGuard のプロファイルである。dns は VPN 内の DNS サーバーである。
    const vpnProfile = (name: string, dns: string[] = []): VPNProfile => ({
      name, backend: "wireguard", ...(dns.length === 0 ? {} : { dns }), wireguard: { servers: ["vpn.example.jp"] },
    });
    const vpnProfiles = [vpnProfile("tundra", ["10.9.9.53"]), vpnProfile("office")];
    const through = (vpn: string, fields: HostDetail["form"]["fields"] = []) => {
      const detail = buildDetail(fields);
      return { ...detail, metadata: { ...detail.metadata, vpn } };
    };
    const hostName = (value: string, line = 2) => ({ keyword: "HostName", values: [value], line, category: "basic", editable: true });

    it("is chosen beside the destination and saved with it", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ vpnProfiles });
      await user.selectOptions(await screen.findByLabelText("VPN"), "tundra");
      await user.click(await screen.findByRole("button", { name: "Save" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ vpn: "tundra" })));
      expect(vi.mocked(onSave).mock.calls[0]![0]).not.toHaveProperty("hostName");
    });

    it("can be taken off", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ vpnProfiles, detail: through("tundra") });
      await user.selectOptions(await screen.findByLabelText("VPN"), "No VPN");
      await user.click(await screen.findByRole("button", { name: "Save" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ vpn: "" })));
    });

    it("is not offered while there is no VPN profile to choose", async () => {
      renderForm();
      expect(await screen.findByLabelText("Host name or IP address")).toBeVisible();
      expect(screen.queryByLabelText("VPN")).not.toBeInTheDocument();
    });

    it("still names a profile that no longer exists, instead of showing no route", async () => {
      renderForm({ detail: through("retired"), vpnProfiles: [vpnProfile("tundra")] });
      expect(await screen.findByLabelText("VPN")).toHaveValue("retired");
      expect(screen.getByRole("option", { name: "retired (profile is gone)" })).toBeInTheDocument();
    });

    it("notes that a host name needs a DNS server inside the VPN, and stops once an address is typed", async () => {
      const user = userEvent.setup();
      renderForm({ detail: through("office", [hostName("lab.example.jp")]), vpnProfiles });
      expect(await screen.findByLabelText("VPN")).toHaveAccessibleDescription(expect.stringContaining("office needs a DNS server inside the VPN"));
      const destination = screen.getByLabelText("Host name or IP address");
      await user.clear(destination);
      await user.type(destination, "10.9.9.1");
      expect(screen.getByLabelText("VPN")).not.toHaveAccessibleDescription();
    });

    it("says nothing about DNS when the profile has a server, or when HostName is set in more than one way", async () => {
      const { unmount } = renderForm({ detail: through("tundra", [hostName("lab.example.jp")]), vpnProfiles });
      expect(await screen.findByLabelText("VPN")).not.toHaveAccessibleDescription();
      unmount();
      renderForm({ detail: through("office", [hostName("lab.example.jp"), hostName("10.9.9.1", 3)]), vpnProfiles });
      expect(await screen.findByLabelText("VPN")).not.toHaveAccessibleDescription();
    });
  });

  it("keeps its draft visible but disables editing while another editor owns the connection", async () => {
    renderForm({ disabled: true });

    expect(await screen.findByLabelText("Host name or IP address")).toBeDisabled();
    expect(screen.getByLabelText("User")).toBeDisabled();
    expect(screen.getByLabelText("Port")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("keeps the draft when the display language changes", async () => {
    const user = userEvent.setup();
    function SwitchToJapanese() {
      const { setLocale } = useLanguage();
      return <button type="button" onClick={() => setLocale("ja")}>日本語</button>;
    }
    renderForm({
      wrapper: ({ children }) => (
        <LanguageProvider initial="en">
          <SwitchToJapanese />
          {children}
        </LanguageProvider>
      ),
    });
    const port = await screen.findByLabelText("Port");
    await user.clear(port);
    await user.type(port, "2222");

    await user.click(screen.getByRole("button", { name: "日本語" }));

    expect(await screen.findByLabelText("ポート")).toHaveValue("2222");
  });

  it("stages a freshly generated key from a fresh inventory and applies it only on Save", async () => {
    const user = userEvent.setup();
    const onPreferredKeyApplied = vi.fn();
    const harness = renderForm({
      preferredKey: { privateKeyId: secondKey.id, privateRelativePath: secondKey.relativePath },
      onPreferredKeyApplied,
    });

    await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(secondKey.id));
    expect(screen.getByText(/staged for this connection/)).toBeInTheDocument();
    expect(harness.onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith(expect.objectContaining({
      identityFile: { action: "set", keyId: secondKey.id },
    }));
    expect(onPreferredKeyApplied).toHaveBeenCalledOnce();
  });

  it("consumes a generated-key handoff when another key is saved instead", async () => {
    const user = userEvent.setup();
    const onPreferredKeyApplied = vi.fn();
    const harness = renderForm({
      preferredKey: { privateKeyId: secondKey.id, privateRelativePath: secondKey.relativePath },
      onPreferredKeyApplied,
    });

    await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(secondKey.id));
    await user.selectOptions(screen.getByLabelText("SSH private key"), privateKey.id);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith(expect.objectContaining({
      identityFile: { action: "set", keyId: privateKey.id },
    }));
    expect(onPreferredKeyApplied).toHaveBeenCalledOnce();
  });

  it("places stable server validation failures beside the affected control", async () => {
    const first = renderForm({
      problem: { code: "connection_hostname_invalid", message: "invalid host" },
    });
    expect(screen.getByText("Host name or IP address: Enter a DNS name, IPv4 address, or unbracketed IPv6 address.")).toBeInTheDocument();
    first.unmount();

    const second = renderForm({
      problem: { code: "identity_file_invalid", message: "invalid key" },
    });
    expect(screen.getByText("The selected SSH private key is no longer available. Reload and choose it again.")).toBeInTheDocument();
    second.unmount();

    renderForm({
      problem: { code: "credential_already_exists", message: "credential exists" },
    });
    expect(await screen.findByText(/saved password with this name already exists/i)).toBeInTheDocument();
  });
  it("shows inherited and default values as placeholders without writing them", async () => {
    renderForm();

    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("");
    expect(screen.getByLabelText("Host name or IP address")).toHaveAttribute("placeholder", "inherited.example");
    expect(screen.getByLabelText("User")).toHaveAttribute("placeholder", "deploy");
    expect(screen.getByLabelText("Port")).toHaveValue("");
    expect(screen.getByLabelText("Port")).toHaveAttribute("placeholder", "22");
    expect(screen.getByTitle("Inherited from config:8.")).toHaveTextContent("inherited");
    expect(screen.getByTitle(/SSH default/)).toHaveTextContent("default");
    expect(screen.queryByRole("button", { name: "Use inherited/default host name" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("keeps a typed value shown even when it equals the inherited one, and goes back from the field", async () => {
    const user = userEvent.setup();
    renderForm();
    const port = screen.getByLabelText("Port");

    await user.type(port, "22");
    expect(port).toHaveValue("22");
    await user.clear(port);
    await user.type(port, "2201");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Use inherited/default port" }));
    expect(port).toHaveValue("");
    expect(port).toHaveAttribute("placeholder", "22");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("goes back to inheritance when a value written on the connection is emptied", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([{ line: 2, keyword: "HostName", values: ["direct.example"], category: "basic", editable: true }]);
    const harness = renderForm({ detail });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.clear(screen.getByLabelText("Host name or IP address"));
    expect(screen.getByLabelText("Host name or IP address")).toHaveAttribute("placeholder", "Inherited or default");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith(expect.objectContaining({ hostName: { action: "inherit" } }));
  });

  describe("a line written without a value", () => {
    const withoutValue = (keyword: string, category: string, line: number): HostDetail["form"]["fields"][number] =>
      ({ keyword, values: [], line, category, editable: true });
    const detail = buildDetail([withoutValue("User", "basic", 2), withoutValue("ProxyJump", "jump", 3)]);

    it("is not an unsaved change when the connection is only opened", async () => {
      const onDirtyChange = vi.fn();
      renderForm({ detail, onDirtyChange });
      await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

      expect(screen.getByLabelText("User")).toHaveValue("");
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      expect(onDirtyChange).not.toHaveBeenCalledWith(true);
    });

    it("stays as it is when another field is saved", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ detail });
      await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
      await user.type(screen.getByLabelText("Port"), "2222");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ port: { action: "set", value: 2222 } })));
      expect(vi.mocked(onSave).mock.calls[0]![0]).not.toHaveProperty("user");
      expect(vi.mocked(onSave).mock.calls[0]![0]).not.toHaveProperty("proxyJump");
    });

    it("is removed when the field goes back to the inherited value, and kept when that is discarded", async () => {
      const user = userEvent.setup();
      const { onSave } = renderForm({ detail });
      await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Use inherited/default user" }));
      await user.click(screen.getByRole("button", { name: "Discard changes" }));
      expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Use inherited/default user" }));
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ user: { action: "inherit" } })));
    });
  });

  it("keeps a port with a character that is not a digit as typed, and refuses it instead of removing the written port", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([{ line: 2, keyword: "Port", values: ["2222"], category: "basic", editable: true }]);
    renderForm({ detail });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    const port = screen.getByLabelText("Port");

    await user.type(port, "e");

    expect(port).toHaveValue("2222e");
    expect(port).toHaveAccessibleDescription("Port must be a whole number from 1 to 65535.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("emits semantic set and inherit changes in one request", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([
      { line: 2, keyword: "User", values: ["root"], category: "basic", editable: true },
      { line: 3, keyword: "Port", values: ["2200"], category: "basic", editable: true },
    ]);
    const harness = renderForm({ detail });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "198.51.100.7");
    await user.clear(screen.getByLabelText("User"));
    await user.click(screen.getByRole("button", { name: "Use inherited/default port" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      hostName: { action: "set", value: "198.51.100.7" },
      user: { action: "inherit" },
      port: { action: "inherit" },
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
  });

  it("says what stands in the way of a saved password only once a password is used", async () => {
    const user = userEvent.setup();
    renderForm({
      passwordEligibility: vi.fn().mockResolvedValue({
        alias: "edge", storable: true, blockers: [], warnings: [{ code: "host_key_unknown" }],
      }),
    });
    expect(await screen.findByLabelText("Password")).toHaveDisplayValue("Not assigned");
    expect(screen.queryByText("The first connection asks you to confirm the host key.")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Password"), "dedicated_password");
    expect(screen.getByText("The first connection asks you to confirm the host key.")).toBeInTheDocument();
  });

  it("says under the key whether a passphrase is saved, even while the vault is locked", async () => {
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
      ]),
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
    });

    expect(await screen.findByText("Unlock the vault to see whether a passphrase is saved for this key.")).toBeInTheDocument();
  });

  it("assigns a saved TOTP from the connection Basic settings", async () => {
    const user = userEvent.setup();
    const harness = renderForm({
      credentials: vi.fn().mockResolvedValue({
        credentials: [
          { kind: "password", name: "office", uses: [] },
          { kind: "totp", name: "pelican-otp", uses: [] },
        ],
      }),
    });
    expect(await screen.findByLabelText("One-time password")).toHaveDisplayValue("Not assigned");

    await user.selectOptions(screen.getByLabelText("One-time password"), "saved_totp");
    await user.selectOptions(screen.getByLabelText("Saved TOTP"), "pelican-otp");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: buildDetail().form.entry.identity,
      base: buildDetail().file.contents,
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "saved_totp", credential: "pelican-otp" },
    });
  });

  it("removes an assigned TOTP from the connection Basic settings", async () => {
    const user = userEvent.setup();
    const harness = renderForm({
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "totp", name: "pelican-otp", uses: ["edge"] }],
      }),
    });
    expect(await screen.findByLabelText("One-time password")).toHaveDisplayValue("pelican-otp");

    await user.selectOptions(screen.getByLabelText("One-time password"), "remove");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: buildDetail().form.entry.identity,
      base: buildDetail().file.contents,
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "remove" },
    });
  });

  it("removes password controls and clears a typed secret when a direct key is selected", async () => {
    const user = userEvent.setup();
    const detail = buildDetail();
    const harness = renderForm({ detail });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText("Password"), "dedicated_password");
    expect(screen.getByLabelText("Connection password")).toHaveValue("");
    await user.type(screen.getByLabelText("Connection password"), "new-secret");
    await user.selectOptions(screen.getByLabelText("SSH private key"), secondKey.id);
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Connection password")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("SSH private key"), "");
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByLabelText("Connection password")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("SSH private key"), secondKey.id);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      identityFile: { action: "set", keyId: secondKey.id },
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
  });

  it("marks a legacy direct-key password assignment for cleanup without confirmation", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([
      { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const harness = renderForm({
      detail,
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ aliases: ["edge"] })),
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "password", name: "office", uses: ["edge", "bastion"] }],
      }),
      passwordEligibility: vi.fn().mockResolvedValue({
        alias: "edge", storable: false,
        blockers: [{ code: "identity_file_configured", path: "connections/work/edge.conf", line: 2 }],
        warnings: [],
      }),
    });

    expect(await screen.findByText(/will remove this connection's assignment/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Confirm stored password removal/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      password: { kind: "remove" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
  });

  it("treats IdentityFile none as agent or inherited authentication", async () => {
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["none"], category: "basic", editable: true },
      ]),
    });
    await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(""));
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });

  it("requires unlock before any save while preserving non-secret drafts", async () => {
    const user = userEvent.setup();
    const harness = renderForm({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
    });

    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "draft.example");
    expect(await screen.findByText("Unlock the encrypted vault before saving.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.type(screen.getByLabelText("Master password"), "the master password");
    await user.click(screen.getByRole("button", { name: "Unlock vault" }));
    await waitFor(() => expect(harness.unlockVault).toHaveBeenCalledWith("the master password"));
    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("draft.example");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("マスターパスワードの欄でEnterを押すとVaultのロックを解除し、保存していない変更は残す", async () => {
    const user = userEvent.setup();
    const harness = renderForm({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
    });
    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "draft.example");

    await user.type(await screen.findByLabelText("Master password"), "the master password{Enter}");

    await waitFor(() => expect(harness.unlockVault).toHaveBeenCalledWith("the master password"));
    await waitFor(() => expect(screen.queryByLabelText("Master password")).toBeNull());
    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("draft.example");
  });

  it("hides the notice of a refused unlock on request", async () => {
    const user = userEvent.setup();
    renderForm({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
      unlockVault: vi.fn().mockRejectedValue(new Error("wrong passphrase")),
    });
    await user.type(await screen.findByLabelText("Master password"), "a mistyped master");
    await user.click(screen.getByRole("button", { name: "Unlock vault" }));
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent("The encrypted vault could not be unlocked.");

    await user.click(within(failure).getByRole("button", { name: "Hide this notice" }));

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("saves config-only changes from shared state when credential metadata is unavailable", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([
      { line: 2, keyword: "HostName", values: ["edge.example"], category: "basic", editable: true },
      { line: 3, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const savedState: ConnectionSavedState = {
      detail,
      keys: { status: "ready", value: [privateKey, secondKey, unencryptedKey] },
      identityFileMissing: false,
      vault: {
        status: "ready",
        value: vaultStatus(),
      },
      credentials: { status: "failed" },
      eligibility: {
        status: "ready",
        value: { alias: "edge", storable: true, blockers: [], warnings: [] },
      },
    };
    const onDirtyChange = vi.fn();
    const harness = renderForm({
      detail,
      savedState,
      onDirtyChange,
      inventory: vi.fn().mockRejectedValue(new Error("must not load")),
      passwordVault: vi.fn().mockRejectedValue(new Error("must not load")),
      credentials: vi.fn().mockRejectedValue(new Error("must not load")),
      passwordEligibility: vi.fn().mockRejectedValue(new Error("must not load")),
    });

    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "retry.example");
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      hostName: { action: "set", value: "retry.example" },
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
    expect(onDirtyChange).toHaveBeenCalledWith(true);
    expect(harness.keyInventory).not.toHaveBeenCalled();
    expect(harness.passwordVault).not.toHaveBeenCalled();
    expect(harness.credentials).not.toHaveBeenCalled();
  });

  it("registers a discard action that restores committed fields and clears secrets", async () => {
    const user = userEvent.setup();
    let discard: (() => void) | null = null;
    renderForm({
      onDiscardReady: (next) => {
        discard = next;
      },
    });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "draft.example");
    await user.selectOptions(screen.getByLabelText("Password"), "dedicated_password");
    await user.type(screen.getByLabelText("Connection password"), "must disappear");
    expect(discard).not.toBeNull();
    act(() => discard!());

    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("");
    expect(screen.getByLabelText("Host name or IP address")).toHaveAttribute("placeholder", "inherited.example");
    expect(screen.queryByLabelText("Connection password")).not.toBeInTheDocument();
  });

  it("offers an explicit discard action in the save bar", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "draft.example");
    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("");
    expect(screen.getByLabelText("Host name or IP address")).toHaveAttribute("placeholder", "inherited.example");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("requires explicit confirmation before removing an assigned password", async () => {
    const user = userEvent.setup();
    const detail = buildDetail();
    const harness = renderForm({
      detail,
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ aliases: ["edge"] })),
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "password", name: "office", uses: ["edge", "bastion"] }],
      }),
    });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    expect(screen.getByLabelText("Password")).toHaveDisplayValue("office (saved password)");
    await user.selectOptions(screen.getByLabelText("Password"), "remove");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Confirm stored password removal" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      password: { kind: "remove" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
  });

  it("does not count a stopped password as an unsaved change, so leaving the connection asks nothing", async () => {
    const onDirtyChange = vi.fn();
    renderForm({
      onDirtyChange,
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ aliases: ["edge"] })),
      credentials: vi.fn().mockResolvedValue({ credentials: [{ kind: "password", name: "office", uses: ["edge"] }] }),
      passwordEligibility: vi.fn().mockResolvedValue({ alias: "edge", storable: true, blockers: [], warnings: [], passwordBinding: "stale" }),
    });
    expect(await screen.findByText(/The saved password is not used because the destination settings changed/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
  });

  it("does not count a password left on a connection that names a key as an unsaved change, until a key is chosen", async () => {
    const user = userEvent.setup();
    const onDirtyChange = vi.fn();
    renderForm({
      onDirtyChange,
      detail: buildDetail([{ line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true }]),
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ aliases: ["edge"] })),
      credentials: vi.fn().mockResolvedValue({ credentials: [{ kind: "password", name: "office", uses: ["edge"] }] }),
    });
    expect(await screen.findByText(/will remove this connection's assignment/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    await user.selectOptions(screen.getByLabelText("SSH private key"), secondKey.id);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("shows a stale saved password and lets Save confirm the current route", async () => {
    const user = userEvent.setup();
    const detail = buildDetail();
    const harness = renderForm({
      detail,
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ aliases: ["edge"] })),
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "password", name: "office", uses: ["edge"] }],
      }),
      passwordEligibility: vi.fn().mockResolvedValue({
        alias: "edge", storable: true, blockers: [], warnings: [], passwordBinding: "stale",
      }),
    });

    expect(await screen.findByLabelText("Password")).toHaveDisplayValue("office (saved password)");
    expect(screen.getByText(/The saved password is not used because the destination settings changed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/saving allows the assigned password or one-time password/i)).toBeInTheDocument();
    expect(harness.onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save and confirm" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      password: { kind: "confirm_route" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
  });

  it("leaves duplicate and custom direct authentication fields read-only for Advanced", async () => {
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "HostName", values: ["one.example"], category: "basic", editable: true },
        { line: 3, keyword: "hostname", values: ["two.example"], category: "basic", editable: true, duplicate: true },
        { line: 4, keyword: "IdentityFile", values: ["/opt/custom/key"], category: "basic", editable: true },
      ]),
    });

    expect(screen.getByLabelText("Host name or IP address")).toBeDisabled();
    expect(screen.getByText(/multiple direct HostName values/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    expect(screen.getByLabelText("SSH private key")).toBeDisabled();
    expect(screen.getByText(/custom IdentityFile path/i)).toBeInTheDocument();
  });

  it("says the key file is missing instead of calling it a custom path once the key was moved to the trash", async () => {
    renderForm({
      detail: buildDetail([{ line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true }]),
      inventory: vi.fn().mockResolvedValue({ ...inventory, items: [secondKey] }),
    });

    expect(await screen.findByText(/^The file ~\/\.ssh\/id_work was not found\./)).toBeInTheDocument();
    expect(screen.getByLabelText("SSH private key")).toHaveDisplayValue("~/.ssh/id_work");
    expect(screen.queryByText(/custom IdentityFile path/i)).not.toBeInTheDocument();
  });

  it.each<{ written: string; fields: HostDetail["form"]["fields"] }>([
    {
      written: "a host name with %h and a user with a space",
      fields: [
        { line: 2, keyword: "HostName", values: ["%h.example"], category: "basic", editable: true },
        { line: 3, keyword: "User", values: ["build bot"], category: "basic", editable: true },
      ],
    },
    {
      written: "a host name written twice",
      fields: [
        { line: 2, keyword: "HostName", values: ["one.example"], category: "basic", editable: true },
        { line: 3, keyword: "HostName", values: ["two.example"], category: "basic", editable: true, duplicate: true },
      ],
    },
  ])("saves another field of a connection with $written, and finds no fault with what was not touched", async ({ fields }) => {
    const user = userEvent.setup();
    const detail = buildDetail(fields);
    const harness = renderForm({ detail });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    expect(screen.queryByText(/Enter a DNS name/)).not.toBeInTheDocument();
    expect(screen.queryByText(/User cannot contain/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Port"), "2222");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      port: { action: "set", value: 2222 },
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "unchanged" },
      totp: { kind: "unchanged" },
    });
  });

  it("refuses a host name typed over one with %h when it cannot be one", async () => {
    const user = userEvent.setup();
    renderForm({ detail: buildDetail([{ line: 2, keyword: "HostName", values: ["%h.example"], category: "basic", editable: true }]) });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.type(screen.getByLabelText("Host name or IP address"), " backup");

    expect(screen.getByText(/Enter a DNS name/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  // パスワードがまだ空でも止める。止めないと、ほかの欄だけが保存され、入力した保存名が理由も出ずに消える。
  it("双方向制御文字のある保存名があるあいだは、ほかの欄の変更も保存せず、理由を欄の下に出す", async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    await user.type(screen.getByLabelText("Host name or IP address"), "r100.example");
    await user.selectOptions(screen.getByLabelText("Password"), "new_shared_password");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    const name = screen.getByLabelText("Saved password name");

    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.type(screen.getByLabelText("New password"), "shared-secret");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(name, { target: { value: "dunlin" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("clears a rejected password but preserves the connection draft", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue(new Error("conflict"));
    renderForm({ onSave });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "retry.example");
    await user.selectOptions(screen.getByLabelText("Password"), "dedicated_password");
    await user.type(screen.getByLabelText("Connection password"), "must-clear");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Basic settings could not be saved");
    expect(screen.getByLabelText("Host name or IP address")).toHaveValue("retry.example");
    expect(screen.getByLabelText("Connection password")).toHaveValue("");
  });

  it("refreshes a password-only success even when the SSH file bytes do not change", async () => {
    const user = userEvent.setup();
    const passwordVault = vi.fn()
      .mockResolvedValueOnce(vaultStatus())
      .mockResolvedValueOnce(vaultStatus({ aliases: ["edge"] }));
    renderForm({ passwordVault });
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText("Password"), "dedicated_password");
    await user.type(screen.getByLabelText("Connection password"), "password-only");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveDisplayValue("Password for this connection"));
    expect(screen.getByLabelText("Password")).toHaveValue("unchanged");
    expect(screen.queryByLabelText("Connection password")).not.toBeInTheDocument();
    expect(passwordVault).toHaveBeenCalledTimes(2);
  });

  it("shows no key-passphrase editor for no key, custom path, or multiple direct keys", async () => {
    const first = renderForm();
    await waitFor(() => expect(screen.queryByText("Loading authentication options…")).not.toBeInTheDocument());
    expect(screen.queryByLabelText("New saved key passphrase")).not.toBeInTheDocument();
    first.unmount();

    const custom = renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["/opt/custom/key"], category: "basic", editable: true },
      ]),
    });
    await waitFor(() => expect(screen.getByLabelText("SSH private key")).toBeDisabled());
    expect(screen.queryByLabelText("New saved key passphrase")).not.toBeInTheDocument();
    custom.unmount();

    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
        { line: 3, keyword: "IdentityFile", values: ["~/.ssh/id_plain"], category: "basic", editable: true },
      ]),
    });
    await waitFor(() => expect(screen.getByLabelText("SSH private key")).toBeDisabled());
    expect(screen.queryByLabelText("New saved key passphrase")).not.toBeInTheDocument();
  });

  it("asks for no saved passphrase for an unencrypted selected key", async () => {
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_plain"], category: "basic", editable: true },
      ]),
    });
    await waitFor(() => expect(screen.getByLabelText("SSH private key")).toHaveValue(unencryptedKey.id));
    expect(screen.queryByLabelText("New saved key passphrase")).not.toBeInTheDocument();
  });

  it("distinguishes unsaved, shared named, and key-dedicated passphrases without prefilling values", async () => {
    const detail = buildDetail([
      { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const unsaved = renderForm({
      detail,
      credentials: vi.fn().mockResolvedValue({ credentials: [] }),
    });
    expect(await screen.findByText("No passphrase is saved for this key.")).toBeInTheDocument();
    expect(screen.getByLabelText("New saved key passphrase")).toHaveValue("");
    unsaved.unmount();

    const shared = renderForm({
      detail,
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "key_passphrase", name: "team-key", uses: ["id_work", "id_other"] }],
      }),
    });
    expect(await screen.findByText(/uses the shared saved passphrase “team-key”/i)).toBeInTheDocument();
    expect(screen.getByText(/also used by 1 other key/i)).toBeInTheDocument();
    shared.unmount();

    renderForm({
      detail,
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ dedicatedKeyPassphrases: ["id_work"] })),
    });
    expect(await screen.findByText("A passphrase is saved only for this key.")).toBeInTheDocument();
  });

  it("opens key-passphrase editing only when the selected key has no saved value", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([
      { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const unsaved = renderForm({
      detail,
      credentials: vi.fn().mockResolvedValue({ credentials: [] }),
    });
    await screen.findByText("No passphrase is saved for this key.");
    const unsavedSection = screen.getByText("Save or change key passphrase").closest("details");
    await waitFor(() => expect(unsavedSection).toHaveAttribute("open"));
    expect(screen.getByLabelText("New saved key passphrase")).toBeVisible();
    unsaved.unmount();

    const named = renderForm({ detail });
    await screen.findByText(/uses the shared saved passphrase “id_work”/i);
    const namedSection = screen.getByText("Save or change key passphrase").closest("details");
    expect(namedSection).not.toHaveAttribute("open");
    expect(screen.getByLabelText("New saved key passphrase")).not.toBeVisible();
    await user.click(screen.getByText("Save or change key passphrase"));
    expect(namedSection).toHaveAttribute("open");
    expect(screen.getByLabelText("New saved key passphrase")).toBeVisible();
    named.unmount();

    renderForm({
      detail,
      credentials: vi.fn().mockResolvedValue({ credentials: [] }),
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ dedicatedKeyPassphrases: ["id_work"] })),
    });
    await screen.findByText("A passphrase is saved only for this key.");
    expect(screen.getByText("Save or change key passphrase").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByLabelText("New saved key passphrase")).not.toBeVisible();
  });

  it("requires matching key-passphrase fields and sends one mutation with the Basic save", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([
      { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const harness = renderForm({
      detail,
      credentials: vi.fn().mockResolvedValue({ credentials: [] }),
    });
    await screen.findByText("No passphrase is saved for this key.");
    await user.type(screen.getByLabelText("New saved key passphrase"), "correct phrase");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(screen.getByLabelText("Confirm saved key passphrase"), "wrong phrase");
    expect(screen.getByText("The key passphrases do not match.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.clear(screen.getByLabelText("Confirm saved key passphrase"));
    await user.type(screen.getByLabelText("Confirm saved key passphrase"), "correct phrase");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.onSave).toHaveBeenCalledWith({
      identity: detail.form.entry.identity,
      base: detail.file.contents,
      password: { kind: "unchanged" },
      keyPassphrase: { kind: "set_dedicated", keyId: privateKey.id, passphrase: "correct phrase" },
      totp: { kind: "unchanged" },
    });
  });

  it("does not ignore a confirmation-only key-passphrase draft", async () => {
    const user = userEvent.setup();
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
      ]),
      credentials: vi.fn().mockResolvedValue({ credentials: [] }),
    });

    await user.type(await screen.findByLabelText("Confirm saved key passphrase"), "confirmation only");
    expect(screen.getByText("The key passphrases do not match.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps a key-passphrase draft while another Basic field changes", async () => {
    const user = userEvent.setup();
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
      ]),
      credentials: vi.fn().mockResolvedValue({ credentials: [] }),
    });

    await user.type(await screen.findByLabelText("New saved key passphrase"), "independent phrase");
    await user.type(screen.getByLabelText("Confirm saved key passphrase"), "independent phrase");
    await user.clear(screen.getByLabelText("Host name or IP address"));
    await user.type(screen.getByLabelText("Host name or IP address"), "changed.example");
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    expect(screen.getByLabelText("New saved key passphrase")).toHaveValue("independent phrase");
    expect(screen.getByLabelText("Confirm saved key passphrase")).toHaveValue("independent phrase");
  });

  it("clears both key-passphrase fields when the selected key changes", async () => {
    const user = userEvent.setup();
    renderForm({
      detail: buildDetail([
        { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
      ]),
    });
    await user.type(await screen.findByLabelText("New saved key passphrase"), "must clear");
    await user.type(screen.getByLabelText("Confirm saved key passphrase"), "must clear");
    await user.selectOptions(screen.getByLabelText("SSH private key"), secondKey.id);
    expect(screen.getByLabelText("New saved key passphrase")).toHaveValue("");
    expect(screen.getByLabelText("Confirm saved key passphrase")).toHaveValue("");
  });

  it("clears submitted key-passphrase fields after both success and failure", async () => {
    const user = userEvent.setup();
    const detail = buildDetail([
      { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const success = renderForm({ detail });
    await user.type(await screen.findByLabelText("New saved key passphrase"), "success phrase");
    await user.type(screen.getByLabelText("Confirm saved key passphrase"), "success phrase");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByLabelText("New saved key passphrase")).toHaveValue(""));
    expect(screen.getByLabelText("Confirm saved key passphrase")).toHaveValue("");
    success.unmount();

    renderForm({ detail, onSave: vi.fn().mockRejectedValue(new Error("wrong")) });
    await user.type(await screen.findByLabelText("New saved key passphrase"), "failure phrase");
    await user.type(screen.getByLabelText("Confirm saved key passphrase"), "failure phrase");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByLabelText("New saved key passphrase")).toHaveValue(""));
    expect(screen.getByLabelText("Confirm saved key passphrase")).toHaveValue("");
  });

  it("shows wrong and stale key-passphrase problems beside the editor", async () => {
    const detail = buildDetail([
      { line: 2, keyword: "IdentityFile", values: ["~/.ssh/id_work"], category: "basic", editable: true },
    ]);
    const wrong = renderForm({ detail, problem: { code: "wrong_passphrase", message: "wrong" } });
    expect(await screen.findByText("The entered passphrase does not unlock the selected private key.")).toBeInTheDocument();
    wrong.unmount();
    renderForm({ detail, problem: { code: "external_change", message: "changed" } });
    expect(await screen.findByText("The selected private key changed. Reload before saving its passphrase.")).toBeInTheDocument();
  });
});
