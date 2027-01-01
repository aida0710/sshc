import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteKeyPanel } from "./RemoteKeyPanel";
import { ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/context";
import type { RemoteKeyPlan, RemoteKeysApi } from "./api";
import type { KeysApi } from "../keys/api";

afterEach(() => {
  vi.restoreAllMocks();
});

const publicKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPr0nHGmQb99GXmUofxJM4BXGwGzO0jGsQFBspODbkvS deploy@laptop";
const fingerprint = "SHA256:bytFrSjxj2qRszG8sHhWN+YO3b9vDSU3gQtMorwKpEs";
const registerFailedText = "The key was not registered.";

const plan: RemoteKeyPlan = {
  alias: "bastion",
  user: "deploy",
  hostname: "bastion.example.com",
  port: "22",
  valuesFrom: "engine",
  fingerprint,
  keyPath: "~/.ssh/id_ed25519.pub",
  keyLine: publicKey,
  remotePath: "~/.ssh/authorized_keys",
  routine: "set -e\numask 077\ngrep -qxF \"$key\" \"$HOME/.ssh/authorized_keys\"\n",
  supported: true,
  manual: [
    "Open a session to the host yourself and check which shell the account uses.",
    "Append the public key line shown above to ~/.ssh/authorized_keys as a single line.",
  ],
  executableDirectives: [],
  actionToken: "a".repeat(43),
};

const proxyCommand = {
  keyword: "ProxyCommand",
  command: "/usr/bin/nc %h %p",
  path: "~/.ssh/config",
  line: 4,
  onConnect: true,
  overridable: false,
};

function buildKeys(overrides: Partial<Pick<KeysApi, "inventory" | "publicKey">> = {}) {
  return {
    inventory: vi.fn().mockResolvedValue({
      items: [
        {
          id: "key-pub",
          relativePath: "id_ed25519.pub",
          kind: "public_key",
          container: "",
          algorithm: "ed25519",
          keyType: "ssh-ed25519",
          bits: 256,
          encrypted: false,
          fingerprint,
          comment: "aida@laptop",
          permission: "0644",
          permissionRisk: false,
          references: [],
          notes: [],
        },
        {
          id: "key-private",
          relativePath: "id_ed25519",
          kind: "private_key",
          container: "OPENSSH PRIVATE KEY",
          algorithm: "ed25519",
          keyType: "ssh-ed25519",
          bits: 256,
          encrypted: true,
          fingerprint,
          comment: "",
          permission: "0600",
          permissionRisk: false,
          references: [],
          notes: [],
        },
      ],
      unreadable: [],
      agentDelegations: [],
      unresolvedReferences: [],
      agentAvailable: false,
      agentIdentities: [],
    }),
    publicKey: vi.fn().mockResolvedValue({
      id: "key-pub",
      relativePath: "id_ed25519.pub",
      publicKey: `${publicKey}\n`,
      fingerprint,
      comment: "aida@laptop",
    }),
    ...overrides,
  };
}

function buildApi(overrides: Partial<RemoteKeysApi> = {}): RemoteKeysApi {
  return {
    plan: vi.fn().mockResolvedValue(plan),
    register: vi.fn().mockResolvedValue({ outcome: "added", exitCode: 0, stderr: "", truncated: false }),
    ...overrides,
  };
}

// typeKeyByHand は、~/.ssh から選んだ公開鍵をやめ、公開鍵のファイルと行を手で入力する。
async function typeKeyByHand(user: ReturnType<typeof userEvent.setup>, path: string, line: string) {
  await user.selectOptions(screen.getByLabelText("Public key from ~/.ssh"), "");
  const file = screen.getByLabelText("Public key file");
  await user.clear(file);
  await user.type(file, path);
  const keyLine = screen.getByLabelText("Public key line");
  await user.clear(keyLine);
  await user.type(keyLine, line);
}

async function fillForm() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Host alias"), "bastion");
  await typeKeyByHand(user, "~/.ssh/id_ed25519.pub", publicKey);
}

async function fetchPlan(api: RemoteKeysApi) {
  render(<RemoteKeyPanel api={api} keys={buildKeys()} />);
  await fillForm();
  await userEvent.click(screen.getByRole("button", { name: "Show what this would do" }));
  return screen.findByRole("region", { name: "Confirm remote registration" });
}

describe("RemoteKeyPanel", () => {
  it("filters saved connections and registers the key on multiple selected hosts", async () => {
    const user = userEvent.setup();
    const api = buildApi({
      plan: vi.fn().mockImplementation(async (input) => ({
        ...plan,
        alias: input.alias,
        hostname: `${input.alias}.example.com`,
        actionToken: input.alias.padEnd(43, "x").slice(0, 43),
      })),
    });
    render(
      <RemoteKeyPanel
        api={api}
        keys={buildKeys()}
        hosts={["zeta", "db-prod", "alpha", "db-stage"]}
      />,
    );

    const search = screen.getByRole("searchbox", { name: "Host alias" });
    await user.type(search, "db");
    expect(screen.getByRole("checkbox", { name: "db-prod" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "db-stage" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "alpha" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Select matches" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await user.clear(search);
    expect(screen.getByRole("checkbox", { name: "db-prod" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "db-stage" })).toBeChecked();

    await typeKeyByHand(user, "~/.ssh/id_ed25519.pub", publicKey);
    await user.click(screen.getByRole("button", { name: "Show what this would do" }));

    await waitFor(() => expect(api.plan).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("region", { name: "Confirm registration on 2 hosts" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Register on 2 hosts" }));
    await waitFor(() => expect(api.register).toHaveBeenCalledTimes(2));
    expect(api.register).toHaveBeenCalledWith(expect.objectContaining({ alias: "db-prod" }));
    expect(api.register).toHaveBeenCalledWith(expect.objectContaining({ alias: "db-stage" }));
    expect(screen.getByText("db-prod", { selector: "li span" })).toBeInTheDocument();
    expect(screen.getByText("db-stage", { selector: "li span" })).toBeInTheDocument();
  });

  it("preloads a handed-off public key from fresh inventory without planning or registering", async () => {
    const api = buildApi();
    const keys = buildKeys();
    const onPreferredPublicKeyHandled = vi.fn();
    render(
      <RemoteKeyPanel
        api={api}
        keys={keys}
        preferredPublicKeyPath="id_ed25519.pub"
        onPreferredPublicKeyHandled={onPreferredPublicKeyHandled}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText("Public key from ~/.ssh")).toHaveValue("key-pub"));
    expect(screen.getByLabelText("Public key line")).toHaveValue(publicKey);
    expect(keys.inventory).toHaveBeenCalled();
    expect(keys.publicKey).toHaveBeenCalledWith("key-pub");
    expect(onPreferredPublicKeyHandled).toHaveBeenCalledOnce();
    expect(api.plan).not.toHaveBeenCalled();
    expect(api.register).not.toHaveBeenCalled();
  });

  it("does not let a delayed handed-off key replace inputs that were already planned", async () => {
    const manualKey = publicKey.replace("deploy@laptop", "manual@laptop");
    let resolvePublicKey!: (value: Awaited<ReturnType<KeysApi["publicKey"]>>) => void;
    const pendingPublicKey = new Promise<Awaited<ReturnType<KeysApi["publicKey"]>>>((resolve) => {
      resolvePublicKey = resolve;
    });
    const keys = buildKeys({ publicKey: vi.fn().mockReturnValue(pendingPublicKey) });
    const api = buildApi();
    const onPreferredPublicKeyHandled = vi.fn();
    const user = userEvent.setup();
    render(
      <RemoteKeyPanel
        api={api}
        keys={keys}
        preferredPublicKeyPath="id_ed25519.pub"
        onPreferredPublicKeyHandled={onPreferredPublicKeyHandled}
      />,
    );
    await waitFor(() => expect(keys.publicKey).toHaveBeenCalledWith("key-pub"));

    await user.type(screen.getByLabelText("Host alias"), "bastion");
    await user.type(screen.getByLabelText("Public key file"), "~/.ssh/id_manual.pub");
    await user.type(screen.getByLabelText("Public key line"), manualKey);
    await user.click(screen.getByRole("button", { name: "Show what this would do" }));
    await screen.findByRole("region", { name: "Confirm remote registration" });

    resolvePublicKey({
      id: "key-pub",
      relativePath: "id_ed25519.pub",
      publicKey: `${publicKey}\n`,
      fingerprint,
      comment: "aida@laptop",
    });
    await waitFor(() => expect(screen.getByLabelText("Public key file")).toHaveValue("~/.ssh/id_manual.pub"));
    expect(screen.getByLabelText("Public key line")).toHaveValue(manualKey);
    expect(onPreferredPublicKeyHandled).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Register the key" }));
    await waitFor(() => expect(api.register).toHaveBeenCalledWith({
      alias: "bastion",
      keyPath: "~/.ssh/id_manual.pub",
      publicKey: manualKey,
      acknowledgeExecutable: false,
      actionToken: plan.actionToken,
    }));
  });

  it("names the task rather than the implementation area", () => {
    render(<RemoteKeyPanel api={buildApi()} keys={buildKeys()} />);

    expect(screen.getByRole("heading", { name: "Install Key on Server" })).toBeInTheDocument();
  });

  it("shows the alias, the effective user, the fingerprint and the change before any remote request", async () => {
    const api = buildApi();
    const confirmation = await fetchPlan(api);

    expect(within(confirmation).getByText("bastion")).toBeInTheDocument();
    expect(within(confirmation).getByText("deploy")).toBeInTheDocument();
    expect(within(confirmation).getByText("bastion.example.com:22")).toBeInTheDocument();
    expect(within(confirmation).getByText(fingerprint)).toBeInTheDocument();
    expect(within(confirmation).getByText(/Add one line to ~\/\.ssh\/authorized_keys/)).toBeInTheDocument();
    expect(within(confirmation).getByLabelText("Public key line to append")).toHaveTextContent(publicKey);
    expect(within(confirmation).getByLabelText("Remote command")).toHaveTextContent("umask 077");
    expect(api.register).not.toHaveBeenCalled();
  });

  it("keeps the confirm control unavailable until a plan has been fetched", async () => {
    const api = buildApi();
    render(<RemoteKeyPanel api={api} keys={buildKeys()} />);

    expect(screen.getByRole("button", { name: "Register the key" })).toBeDisabled();
    await fillForm();
    expect(screen.getByRole("button", { name: "Register the key" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Show what this would do" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Register the key" })).toBeEnabled());

    await userEvent.click(screen.getByRole("button", { name: "Register the key" }));
    await waitFor(() =>
      expect(api.register).toHaveBeenCalledWith({
        alias: "bastion",
        keyPath: "~/.ssh/id_ed25519.pub",
        publicKey,
        acknowledgeExecutable: false,
        actionToken: plan.actionToken,
      }),
    );
    expect(await screen.findByText(/added/)).toBeInTheDocument();
  });

  it("withdraws the plan when the target changes, so the confirmation always matches", async () => {
    const api = buildApi();
    const confirmation = await fetchPlan(api);
    expect(confirmation).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Host alias"), "-two");

    expect(screen.queryByRole("region", { name: "Confirm remote registration" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Register the key" })).toBeDisabled();
    expect(api.register).not.toHaveBeenCalled();
  });

  it("offers manual instructions and no register control when the plan is unsupported", async () => {
    const api = buildApi({ plan: vi.fn().mockResolvedValue({ ...plan, supported: false }) });
    const confirmation = await fetchPlan(api);

    expect(within(confirmation).getByText(/Append the public key line shown above/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Register the key" })).not.toBeInTheDocument();
  });

  it("falls back to manual instructions when the remote turns out to be unsupported", async () => {
    const api = buildApi({
      register: vi.fn().mockRejectedValue(
        new ApiError("unsupported_remote", 422, {
          code: "unsupported_remote",
          message: "this remote environment does not provide the POSIX shell this operation needs",
        }),
      ),
    });
    await fetchPlan(api);

    await userEvent.click(screen.getByRole("button", { name: "Register the key" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(registerFailedText);
    expect(alert).not.toHaveTextContent("unsupported_remote");
    expect(await screen.findByText(/Append the public key line shown above/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Register the key" })).not.toBeInTheDocument();
  });

  it.each([
    ["host_key_unknown", 422, "The key was not registered. The host key is not in known_hosts. Add it in Known Hosts, then try again."],
    ["known_hosts_symlink", 422, "The key was not registered. The host key could not be saved because known_hosts is a symbolic link."],
    ["prompt_unavailable", 422, "The key was not registered. The server asked for a password or code, which cannot be entered during registration."],
    ["connect_refused", 422, "The key was not registered. The connection was refused."],
    ["registration_failed", 500, "The key was not registered. The remote host was left as it was."],
  ])("登録できなかった理由（%s）を、内部のcodeではなく文で伝える", async (code, status, message) => {
    await fetchPlan(buildApi({ register: vi.fn().mockRejectedValue(new ApiError(code, status, null)) }));

    await userEvent.click(screen.getByRole("button", { name: "Register the key" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(alert).not.toHaveTextContent(code);
  });

  it("登録が途中で止まると、接続先のエラーと手動の手順を出し、接続先を変更していないとは言わない", async () => {
    await fetchPlan(buildApi({
      register: vi.fn().mockRejectedValue(new ApiError("registration_incomplete", 422, {
        code: "registration_incomplete", message: "request rejected", detail: "touch: authorized_keys: Permission denied\n",
      })),
    }));

    await userEvent.click(screen.getByRole("button", { name: "Register the key" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The registration did not finish.");
    expect(alert).toHaveTextContent("Error from the host: touch: authorized_keys: Permission denied");
    expect(alert).not.toHaveTextContent("left as it was");
    expect(await screen.findByText(/Append the public key line shown above/)).toBeInTheDocument();
  });

  it("will not register until an unavoidable executable directive is acknowledged", async () => {
    const api = buildApi({
      plan: vi.fn().mockResolvedValue({ ...plan, executableDirectives: [proxyCommand] }),
    });
    const confirmation = await fetchPlan(api);

    expect(within(confirmation).getByText("/usr/bin/nc %h %p")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Register the key" })).toBeDisabled();

    await userEvent.click(screen.getByLabelText(/accept that connecting runs it/));
    await userEvent.click(screen.getByRole("button", { name: "Register the key" }));

    await waitFor(() =>
      expect(api.register).toHaveBeenCalledWith({
        alias: "bastion",
        keyPath: "~/.ssh/id_ed25519.pub",
        publicKey,
        acknowledgeExecutable: true,
        actionToken: plan.actionToken,
      }),
    );
  });

  it("接続時に実行されるコマンドを、接続先ではなくクライアントで実行するものとして確認する", async () => {
    const user = userEvent.setup();
    const api = buildApi({ plan: vi.fn().mockResolvedValue({ ...plan, executableDirectives: [proxyCommand] }) });
    render(<LanguageProvider initial="ja"><RemoteKeyPanel api={api} keys={buildKeys()} hosts={["bastion"]} /></LanguageProvider>);
    await waitFor(() => expect(screen.getByLabelText("~/.sshの公開鍵")).toHaveValue("key-pub"));
    await user.click(screen.getByRole("checkbox", { name: "bastion" }));
    await user.click(screen.getByRole("button", { name: "登録内容を確認" }));

    const confirmation = await screen.findByRole("region", { name: "リモート登録の確認" });
    expect(within(confirmation).getByRole("heading", { name: "接続時にクライアントでコマンドが実行されます" })).toBeVisible();
    expect(within(confirmation).getByLabelText("実行されるコマンドを確認しました")).toBeVisible();
  });

  it("says the public key line is wrong, without the refusal's internal code, and never offers a confirmation", async () => {
    const api = buildApi({
      plan: vi.fn().mockRejectedValue(
        new ApiError("invalid_public_key", 400, {
          code: "invalid_public_key",
          message: "public key must be exactly one valid OpenSSH public key line",
        }),
      ),
    });
    render(<RemoteKeyPanel api={api} keys={buildKeys()} />);
    await fillForm();
    await userEvent.click(screen.getByRole("button", { name: "Show what this would do" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The public key line is not in the expected form.");
    expect(alert).not.toHaveTextContent("invalid_public_key");
    expect(screen.queryByRole("region", { name: "Confirm remote registration" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Register the key" })).toBeDisabled();
  });

  it("tells the user to fix the Include or the size when the configuration cannot back a confirmation", async () => {
    const api = buildApi({
      plan: vi.fn().mockRejectedValue(
        new ApiError("config_not_confirmable", 422, { code: "config_not_confirmable", message: "" }),
      ),
    });
    render(<RemoteKeyPanel api={api} keys={buildKeys()} />);
    await fillForm();
    await userEvent.click(screen.getByRole("button", { name: "Show what this would do" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("an Include in the SSH configuration cannot be read");
    expect(alert).toHaveTextContent("more than 4 MiB");
    expect(alert).not.toHaveTextContent("config_not_confirmable");
  });

  it("says the registration failed, without the refusal's internal code, and stores nothing", async () => {
    const frameworkGlobals = ["IS_REACT_ACT_ENVIRONMENT"];
    const globalsBefore = Object.keys(window);
    const api = buildApi({
      register: vi.fn().mockRejectedValue(
        new ApiError("executable_directive_not_acknowledged", 409, {
          code: "executable_directive_not_acknowledged",
          message: "connecting would run a configured command that has not been acknowledged",
        }),
      ),
    });
    await fetchPlan(api);

    await userEvent.click(screen.getByRole("button", { name: "Register the key" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(registerFailedText);
    expect(alert).not.toHaveTextContent("executable_directive_not_acknowledged");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    const added = Object.keys(window).filter(
      (key) => !globalsBefore.includes(key) && !frameworkGlobals.includes(key),
    );
    expect(added).toEqual([]);
  });

  describe("結果と失敗の場所", () => {
    // between は、first のあとで last の前にあるか。
    const between = (first: HTMLElement, node: HTMLElement, last: HTMLElement) =>
      (first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (node.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

    async function planTwoHosts(overrides: Partial<RemoteKeysApi> = {}) {
      const user = userEvent.setup();
      const api = buildApi({
        plan: vi.fn().mockImplementation(async (input) => ({ ...plan, alias: input.alias, actionToken: input.alias.padEnd(43, "x") })),
        ...overrides,
      });
      render(<RemoteKeyPanel api={api} keys={buildKeys()} hosts={["pelican", "dunlin"]} />);
      await user.click(screen.getByRole("checkbox", { name: "pelican" }));
      await user.click(screen.getByRole("checkbox", { name: "dunlin" }));
      await typeKeyByHand(user, "~/.ssh/id_ed25519.pub", publicKey);
      await user.click(screen.getByRole("button", { name: "Show what this would do" }));
      const confirmation = await screen.findByRole("region", { name: "Confirm registration on 2 hosts" });
      return { user, api, confirmation, register: screen.getByRole("button", { name: "Register on 2 hosts" }) };
    }

    it("登録が済むと、押したボタンと登録内容のあいだに、接続先ごとの結果を出す", async () => {
      const { user, confirmation, register } = await planTwoHosts();
      await user.click(register);

      const done = await screen.findByRole("status");
      expect(done).toHaveTextContent("Registration finished");
      expect(within(done).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
        expect.stringMatching(/^pelican.*added/i),
        expect.stringMatching(/^dunlin.*added/i),
      ]);
      expect(between(register, done, confirmation)).toBe(true);
    });

    it("一部だけ登録できなかったときも、同じ所に接続先ごとの結果を出す", async () => {
      const { user, confirmation, register } = await planTwoHosts({
        register: vi.fn().mockImplementation(async ({ alias }) => {
          if (alias === "dunlin") throw new ApiError("remote_failed", 502, null);
          return { outcome: "added", exitCode: 0, stderr: "", truncated: false };
        }),
      });
      await user.click(register);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Some hosts could not be updated");
      expect(within(alert).getAllByRole("listitem")).toHaveLength(2);
      expect(between(register, alert, confirmation)).toBe(true);
    });

    it("一度使った確認では、もう登録できない", async () => {
      const { user, api, register } = await planTwoHosts();
      await user.click(register);
      await screen.findByRole("status");

      // 確認のトークンは1回きりなので、押しても必ず断られる。もう一度登録するには、登録内容を確認し直す。
      expect(register).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Show what this would do" }));
      await waitFor(() => expect(api.plan).toHaveBeenCalledTimes(4));
      expect(await screen.findByRole("button", { name: "Register on 2 hosts" })).toBeEnabled();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("登録内容を確認できなかったことは、そのボタンのすぐ下に出し、［×］で消せる", async () => {
      const user = userEvent.setup();
      render(<RemoteKeyPanel api={buildApi()} keys={buildKeys()} hosts={["pelican"]} />);
      const describeButton = screen.getByRole("button", { name: "Show what this would do" });
      await user.click(describeButton);

      const alert = await screen.findByRole("alert");
      expect(alert.closest("section")).toBe(describeButton.closest("section"));
      expect(describeButton.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await user.click(within(alert).getByRole("button", { name: "Hide this notice" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("選んだ公開鍵を読めなかったことは、公開鍵の欄の下に出す", async () => {
      const user = userEvent.setup();
      const keys = buildKeys();
      render(<RemoteKeyPanel api={buildApi()} keys={keys} />);
      const picker = await screen.findByLabelText("Public key from ~/.ssh");
      await waitFor(() => expect(picker).toHaveValue("key-pub"));
      vi.mocked(keys.publicKey).mockRejectedValue(new ApiError("key_unreadable", 500, null));
      await user.selectOptions(picker, "");
      await user.selectOptions(picker, "key-pub");

      const alert = await screen.findByRole("alert");
      expect(alert.closest("section")).toBe(picker.closest("section"));
    });
  });

  it("adds no second status region to the shell", async () => {
    const api = buildApi();
    render(<RemoteKeyPanel api={api} keys={buildKeys()} />);

    expect(screen.queryAllByRole("status")).toHaveLength(0);
  });
  it("picks a public key from the inventory instead of asking for it to be typed", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    const keys = buildKeys();
    render(<RemoteKeyPanel api={api} keys={keys} />);

    const picker = await screen.findByLabelText("Public key from ~/.ssh");
    expect(within(picker).getByRole("option", { name: /id_ed25519\.pub/ })).toBeInTheDocument();
    expect(within(picker).queryByRole("option", { name: /id_ed25519 ·/ })).not.toBeInTheDocument();

    await user.selectOptions(picker, "");
    await user.selectOptions(picker, "key-pub");

    await waitFor(() => expect(picker).toHaveValue("key-pub"));
    expect(screen.getByLabelText("Public key line")).toHaveValue(publicKey);
    // ~/.ssh から選んだ鍵はファイルが決まっているので、ファイルの欄は手で入力するときだけ出す。
    expect(screen.queryByLabelText("Public key file")).toBeNull();
    expect(keys.publicKey).toHaveBeenCalledWith("key-pub");
    expect(api.plan).not.toHaveBeenCalled();
  });

  it("chooses the first public key in ~/.ssh when it opens, and sends nothing", async () => {
    const api = buildApi();
    const keys = buildKeys();
    render(<RemoteKeyPanel api={api} keys={keys} />);

    await waitFor(() => expect(screen.getByLabelText("Public key from ~/.ssh")).toHaveValue("key-pub"));
    expect(screen.getByLabelText("Public key line")).toHaveValue(publicKey);
    expect(screen.getByRole("option", { name: "id_ed25519.pub (aida@laptop)" })).toBeInTheDocument();
    expect(api.plan).not.toHaveBeenCalled();
    expect(api.register).not.toHaveBeenCalled();
  });

  it("does not replace a key typed before the first public key was read", async () => {
    let resolvePublicKey!: (value: Awaited<ReturnType<KeysApi["publicKey"]>>) => void;
    const keys = buildKeys({
      publicKey: vi.fn().mockReturnValue(new Promise((resolve) => {
        resolvePublicKey = resolve;
      })),
    });
    const user = userEvent.setup();
    render(<RemoteKeyPanel api={buildApi()} keys={keys} />);
    await waitFor(() => expect(keys.publicKey).toHaveBeenCalledWith("key-pub"));

    const manualKey = publicKey.replace("deploy@laptop", "manual@laptop");
    await user.type(screen.getByLabelText("Public key line"), manualKey);
    resolvePublicKey({ id: "key-pub", relativePath: "id_ed25519.pub", publicKey: `${publicKey}\n`, fingerprint, comment: "aida@laptop" });

    await waitFor(() => expect(screen.getByLabelText("Public key line")).toHaveValue(manualKey));
    expect(screen.getByLabelText("Public key from ~/.ssh")).toHaveValue("");
  });

  it("withdraws a standing plan when a different key is picked", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    const confirmation = await fetchPlan(api);
    expect(confirmation).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Public key from ~/.ssh"), "key-pub");

    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Confirm remote registration" })).not.toBeInTheDocument(),
    );
    expect(api.register).not.toHaveBeenCalled();
  });

  it("keeps the typed fields usable when the inventory cannot be read", async () => {
    const api = buildApi();
    const keys = buildKeys({ inventory: vi.fn().mockRejectedValue(new Error("api_read_failed")) });
    render(<RemoteKeyPanel api={api} keys={keys} />);

    await waitFor(() => expect(keys.inventory).toHaveBeenCalled());
    expect(screen.getByLabelText("Public key file")).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await fillForm();
    expect(screen.getByLabelText("Public key line")).toHaveValue(publicKey);
  });
});
