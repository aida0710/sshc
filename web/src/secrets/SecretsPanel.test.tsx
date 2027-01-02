import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { holdDraftsForLock } from "../routing/draftsAcrossLock";
import { LanguageProvider } from "../i18n/context";
import { ja } from "../i18n/messages";
import { vaultStatus } from "../testing/vaultStatus";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { SecretsPanel } from "./SecretsPanel";
import { ApiError } from "../api/client";
import type { CredentialList } from "../api/credentials";
import type { SecretsApi } from "./SecretsPanel";

function buildApi(overrides: Partial<SecretsApi> = {}): SecretsApi {
  return {
    passwordVault: vi.fn().mockResolvedValue(vaultStatus()),
    initialiseVault: vi.fn().mockResolvedValue(vaultStatus()),
    unlockVault: vi.fn().mockResolvedValue(vaultStatus()),
    lockVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
    credentials: vi.fn().mockResolvedValue({
      credentials: [
        { kind: "password", name: "office-vm", uses: ["web-1", "web-2"], hosts: ["web-1", "web-2"] },
        {
          kind: "key_passphrase",
          name: "build-key",
          uses: ["keys/work/id_work", "keys/work/id_release"],
          hosts: ["build-1", "release-1"],
        },
        {
          kind: "totp",
          name: "production-otp",
          uses: ["bastion"],
          hosts: ["bastion"],
        },
      ],
      dedicatedKeyPassphrases: [{ key: "keys/id_owned", hosts: ["deploy-1"] }],
      keyHostUsageComplete: true,
    }),
    storeCredential: vi.fn().mockResolvedValue({ credentials: [] }),
    revealCredential: vi.fn().mockImplementation(async (kind: string, name: string) => ({
      kind,
      name,
      secret: kind === "password" ? "original-password" : "original-passphrase",
    })),
    updateCredential: vi.fn().mockResolvedValue({
      credentials: [], dedicatedKeyPassphrases: [], keyHostUsageComplete: true,
    }),
    deleteCredential: vi.fn().mockResolvedValue({ credentials: [] }),
    assignCredential: vi.fn().mockResolvedValue({ credentials: [] }),
    unassignCredential: vi.fn().mockResolvedValue({ credentials: [] }),
    totpCodes: vi.fn().mockResolvedValue({
      previous: "111111",
      current: "222222",
      next: "333333",
      periodSeconds: 30,
      remainingSeconds: 17,
    }),
    changeMasterPassword: vi.fn().mockResolvedValue({
      vault: vaultStatus(),
    }),
    updateStatus: vi.fn().mockResolvedValue({ current: "dev", available: false, restartRequired: false }),
    ...overrides,
  } as unknown as SecretsApi;
}

// openRowMenu opens a row's "…" menu and returns the menu, whose items are what the row can do.
async function openRowMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu");
}

describe("SecretsPanel", () => {
  it("names the page as Menu does and lists only its own kind, each with where it is used", async () => {
    render(<SecretsPanel api={buildApi()} kind="password" />);

    const list = await screen.findByRole("region", { name: "Account passwords" });
    expect(screen.getByRole("heading", { name: "Account passwords", level: 2 })).toBeInTheDocument();
    const office = within(list).getByRole("article", { name: "office-vm" });
    expect(within(office).getAllByText("web-1, web-2")[0]).toBeInTheDocument();
    expect(within(list).queryByText("build-key")).not.toBeInTheDocument();
    expect(within(list).queryByText("production-otp")).not.toBeInTheDocument();
  });

  it("names a key passphrase's keys and hosts, and a passphrase kept for one key", async () => {
    render(<SecretsPanel api={buildApi()} kind="key_passphrase" />);

    const build = await screen.findByRole("article", { name: "build-key" });
    expect(within(build).getAllByText("Keys: keys/work/id_work, keys/work/id_release; Hosts: build-1, release-1")[0]).toBeInTheDocument();
    const dedicated = screen.getByRole("article", { name: "keys/id_owned" });
    expect(within(dedicated).getByRole("heading", { name: "id_owned" })).toBeInTheDocument();
    expect(within(dedicated).getAllByText("Dedicated to this key; Hosts: deploy-1")[0]).toBeInTheDocument();
  });

  it("says a credential is not assigned anywhere", async () => {
    const api = buildApi({
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "password", name: "unused-password", uses: [], hosts: [] }],
        dedicatedKeyPassphrases: [],
        keyHostUsageComplete: true,
      }),
    });
    render(<SecretsPanel api={api} kind="password" />);

    const password = await screen.findByRole("article", { name: "unused-password" });
    expect(within(password).getAllByText("Not assigned")[0]).toBeInTheDocument();
  });

  it("says when a key passphrase's hosts could not all be read, on its own page only", async () => {
    const credentials = vi.fn().mockResolvedValue({
      credentials: [
        { kind: "password", name: "office", uses: ["web-1"], hosts: ["web-1"] },
        { kind: "key_passphrase", name: "team", uses: ["keys/id_team"], hosts: [] },
      ],
      dedicatedKeyPassphrases: [],
      keyHostUsageComplete: false,
    });
    const { unmount } = render(<SecretsPanel api={buildApi({ credentials })} kind="key_passphrase" />);

    const team = await screen.findByRole("article", { name: "team" });
    expect(within(team).getAllByText("Keys: keys/id_team; Could not confirm assigned hosts")[0]).toBeInTheDocument();
    expect(screen.getByText(/could not be fully confirmed/i)).toBeInTheDocument();
    unmount();

    render(<SecretsPanel api={buildApi({ credentials })} kind="password" />);
    const office = await screen.findByRole("article", { name: "office" });
    expect(within(office).getAllByText("web-1")[0]).toBeInTheDocument();
    expect(screen.queryByText(/could not be fully confirmed/i)).not.toBeInTheDocument();
  });

  it("opens the form above the list from Add and stores the credential under its name", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="password" />);

    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add an account password" });
    await user.type(within(form).getByLabelText("Name"), "pelican-vm");
    await user.type(within(form).getByLabelText("Password"), "s3cret");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.storeCredential).toHaveBeenCalledWith("password", "pelican-vm", "s3cret"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Add an account password" })).not.toBeInTheDocument());
  });

  it("値の欄でEnterを押すと保存し、保存中にもう一度押しても、2回目は保存しない", async () => {
    const user = userEvent.setup();
    let finish: (list: CredentialList) => void = () => undefined;
    const api = buildApi({ storeCredential: vi.fn(() => new Promise<CredentialList>((resolve) => { finish = resolve; })) });
    render(<SecretsPanel api={api} kind="password" />);

    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add an account password" });
    await user.type(within(form).getByLabelText("Name"), "pelican-vm");
    await user.type(within(form).getByLabelText("Password"), "s3cret{Enter}");
    await waitFor(() => expect(api.storeCredential).toHaveBeenCalledWith("password", "pelican-vm", "s3cret"));

    await user.type(within(form).getByLabelText("Name"), "{Enter}");
    await act(async () => finish({ credentials: [], dedicatedKeyPassphrases: [], keyHostUsageComplete: true }));

    await waitFor(() => expect(screen.queryByRole("region", { name: "Add an account password" })).not.toBeInTheDocument());
    expect(api.storeCredential).toHaveBeenCalledTimes(1);
  });

  it("双方向制御文字のある名前では追加せず、理由を出す", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi()} kind="password" />);
    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add an account password" });
    const name = within(form).getByLabelText("Name");
    await user.type(within(form).getByLabelText("Password"), "s3cret");
    expect(name).toHaveAccessibleDescription("");

    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(name, { target: { value: "dunlin" } });
    expect(name).toBeValid();
    expect(within(form).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("refuses to add a name its kind already has, and keeps what was typed for another name", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="password" />);

    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add an account password" });
    await user.type(within(form).getByLabelText("Name"), "office-vm");
    await user.type(within(form).getByLabelText("Password"), "s3cret");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("A credential with that name already exists. Choose another name.")).toBeInTheDocument();
    expect(api.storeCredential).not.toHaveBeenCalled();
    expect(within(form).getByLabelText("Password")).toHaveValue("s3cret");

    await user.type(within(form).getByLabelText("Name"), "-2");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.storeCredential).toHaveBeenCalledWith("password", "office-vm-2", "s3cret"));
    await waitFor(() => expect(screen.queryByText("A credential with that name already exists. Choose another name.")).not.toBeInTheDocument());
  });

  it.each([
    [
      "画面を開いたあとにほかで追加された名前なら、上書きせずに断る",
      () => Promise.resolve({
        credentials: [{ kind: "password", name: "pelican-vm", uses: [], hosts: [] }],
        dedicatedKeyPassphrases: [], keyHostUsageComplete: true,
      }),
      "A credential with that name already exists. Choose another name.",
    ],
    [
      "今ある名前を読み直せなければ、上書きを防げないので保存しない",
      () => Promise.reject(new ApiError("vault_failed", 500, null)),
      "The credential could not be saved.",
    ],
  ])("［追加］で保存するとき、%s", async (_, readAgain, message) => {
    const user = userEvent.setup();
    const credentials = vi.fn()
      .mockResolvedValueOnce({ credentials: [], dedicatedKeyPassphrases: [], keyHostUsageComplete: true })
      .mockImplementation(readAgain);
    const api = buildApi({ credentials });
    render(<SecretsPanel api={api} kind="password" />);

    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add an account password" });
    await user.type(within(form).getByLabelText("Name"), "pelican-vm");
    await user.type(within(form).getByLabelText("Password"), "s3cret");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText(message)).toBeVisible();
    expect(api.storeCredential).not.toHaveBeenCalled();
    expect(within(form).getByLabelText("Password")).toHaveValue("s3cret");
  });

  it("adds a name that only another kind, or a passphrase kept for one key, has", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="key_passphrase" />);

    for (const name of ["office-vm", "id_owned"]) {
      await user.click(await screen.findByRole("button", { name: "Add" }));
      const form = screen.getByRole("region", { name: "Add a key passphrase" });
      await user.type(within(form).getByLabelText("Name"), name);
      await user.type(within(form).getByLabelText("Key passphrase"), "a passphrase");
      await user.click(within(form).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(api.storeCredential).toHaveBeenCalledWith("key_passphrase", name, "a passphrase"));
      await waitFor(() => expect(screen.queryByRole("region", { name: "Add a key passphrase" })).not.toBeInTheDocument());
    }
  });

  it("keeps what was typed in the form when storing fails", async () => {
    const user = userEvent.setup();
    const api = buildApi({ storeCredential: vi.fn().mockRejectedValue(new Error("invalid TOTP")) });
    render(<SecretsPanel api={api} kind="totp" />);

    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add a one-time password" });
    await user.type(within(form).getByLabelText("Name"), "github");
    await user.type(within(form).getByLabelText("Base32 setup key or otpauth URI", { exact: true }), "not-base32");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("The credential could not be saved.")).toBeInTheDocument();
    expect(within(form).getByLabelText("Name")).toHaveValue("github");
    expect(within(form).getByLabelText("Base32 setup key or otpauth URI", { exact: true })).toHaveValue("not-base32");
  });

  it("keeps the add form and a row's edit form open together, each with what was typed", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi()} kind="password" />);

    await user.click(await screen.findByRole("button", { name: "Add" }));
    const addForm = screen.getByRole("region", { name: "Add an account password" });
    await user.type(within(addForm).getByLabelText("Name"), "half-typed");

    const menu = await openRowMenu(user, "office-vm");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const editForm = await screen.findByRole("region", { name: "Edit account password" });
    await user.type(await within(editForm).findByLabelText("Name"), "-renamed");

    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(within(screen.getByRole("region", { name: "Add an account password" })).getByLabelText("Name")).toHaveValue("half-typed");
    expect(within(screen.getByRole("region", { name: "Edit account password" })).getByLabelText("Name")).toHaveValue("office-vm-renamed");
  });

  it("offers the codes around the current one only once they have come", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi({ totpCodes: vi.fn().mockReturnValue(new Promise(() => {})) })} kind="totp" />);

    const menu = await openRowMenu(user, "production-otp");

    expect(within(menu).getByRole("menuitem", { name: "Show the codes before and after" })).toBeDisabled();
  });

  it("shows a one-time password's current code and tells how to assign it", async () => {
    render(<SecretsPanel api={buildApi()} kind="totp" />);

    const token = await screen.findByRole("article", { name: "production-otp" });
    expect(await within(token).findByText("222 222")).toBeVisible();
    expect(within(token).queryByText("111 111")).not.toBeInTheDocument();
    expect(screen.getByText(/choose the code under One-time password in Basic/)).toBeInTheDocument();
  });

  it("opens the codes around the current one under the row from its menu", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi()} kind="totp" />);
    await screen.findByText("222 222");

    const menu = await openRowMenu(user, "production-otp");
    await user.click(within(menu).getByRole("menuitem", { name: "Show the codes before and after" }));

    expect(screen.getByText("111 111")).toBeVisible();
    expect(screen.getByText("333 333")).toBeVisible();
  });

  it("ワンタイムパスワードのシークレットだけを変えて保存すると、新しいシークレットのコードに変わる", async () => {
    const user = userEvent.setup();
    const codesOfFormerSecret = { previous: "111111", current: "222222", next: "333333", periodSeconds: 30, remainingSeconds: 17 };
    const saved = {
      credentials: [{ kind: "totp", name: "production-otp", uses: ["bastion"], hosts: ["bastion"] }],
      dedicatedKeyPassphrases: [], keyHostUsageComplete: true,
    };
    const api = buildApi({
      totpCodes: vi.fn().mockResolvedValueOnce(codesOfFormerSecret).mockResolvedValue({ ...codesOfFormerSecret, current: "555555" }),
      updateCredential: vi.fn().mockResolvedValue(saved),
    });
    render(<SecretsPanel api={api} kind="totp" />);
    expect(await screen.findByText("222 222")).toBeVisible();

    const menu = await openRowMenu(user, "production-otp");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const form = await screen.findByRole("region", { name: "Edit one-time password" });
    await user.type(await within(form).findByLabelText("Setup key or otpauth URI"), "2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("555 555")).toBeVisible();
    expect(screen.queryByText("222 222")).not.toBeInTheDocument();
  });

  it("takes a one-time password off a host from the row's assigned hosts", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="totp" />);

    const menu = await openRowMenu(user, "production-otp");
    await user.click(within(menu).getByRole("menuitem", { name: "Assigned hosts (1)" }));
    await user.click(screen.getByRole("button", { name: "Remove the one-time password assignment from bastion" }));

    await waitFor(() => expect(api.unassignCredential).toHaveBeenCalledWith("totp", "bastion"));
  });

  it("edits the saved account password under its row, name and value together", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="password" />);

    const menu = await openRowMenu(user, "office-vm");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));

    const form = await screen.findByRole("region", { name: "Edit account password" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const name = await within(form).findByLabelText("Name");
    const value = within(form).getByLabelText("Password");
    expect(name).toHaveValue("office-vm");
    expect(value).toHaveValue("original-password");
    expect(value).toHaveAttribute("type", "password");

    await user.clear(name);
    await user.type(name, "office-shared");
    await user.clear(value);
    await user.type(value, "rotated-password");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.updateCredential).toHaveBeenCalledWith(
      "password", "office-vm", { name: "office-shared", secret: "rotated-password" },
    ));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Edit account password" })).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // openEdit は、行の編集を開き、保存済みの値を読み込んだフォームを返す。
  async function openEdit(user: ReturnType<typeof userEvent.setup>, name: string, heading: string) {
    const menu = await openRowMenu(user, name);
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const form = await screen.findByRole("region", { name: heading });
    await within(form).findByLabelText("Name");
    return form;
  }

  it.each([
    ["セットアップキーが誤っていると、その理由を伝える", new ApiError("invalid_totp", 400, null), "The setup key could not be read. Enter a Base32 setup key or an otpauth URI."],
    ["認証情報が無くなっていると、その理由を伝える", new ApiError("unknown_credential", 404, null), "This credential was not found. It may have been renamed or deleted elsewhere."],
    ["分からない理由では、保存できなかったことだけを伝える", new ApiError("invalid_request", 400, null), "The changes could not be saved."],
  ])("編集を保存できないとき、%s", async (_, refusal, message) => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi({ updateCredential: vi.fn().mockRejectedValue(refusal) })} kind="totp" />);
    const form = await openEdit(user, "production-otp", "Edit one-time password");

    await user.type(within(form).getByLabelText("Setup key or otpauth URI"), "1189!!");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await within(form).findByRole("alert")).toHaveTextContent(message);
    expect(within(form).getByLabelText("Setup key or otpauth URI")).toHaveValue("original-passphrase1189!!");
  });

  it("双方向制御文字のある名前には変更せず、理由を欄の下に出す", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi()} kind="password" />);
    const form = await openEdit(user, "office-vm", "Edit account password");
    const name = within(form).getByLabelText("Name");

    fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("保存済みの名前に双方向制御文字があっても、名前を変えなければ値を更新でき、名前を変えると新しい名前を検査する", async () => {
    const user = userEvent.setup();
    const savedName = "ops\u202edunlin";
    const api = buildApi({
      credentials: vi.fn().mockResolvedValue({
        credentials: [{ kind: "password", name: savedName, uses: [], hosts: [] }], dedicatedKeyPassphrases: [], keyHostUsageComplete: true,
      }),
    });
    render(<SecretsPanel api={api} kind="password" />);
    const form = await openEdit(user, savedName, "Edit account password");
    const name = within(form).getByLabelText("Name");

    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "rotated-password" } });
    expect(name).toHaveAccessibleDescription("");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    fireEvent.change(name, { target: { value: `${savedName}-2` } });
    expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(name, { target: { value: savedName } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateCredential).toHaveBeenCalledWith("password", savedName, { name: savedName, secret: "rotated-password" }));
  });

  it("保存済みの値を読み込めないと、内部のcodeではなく、読み込めなかったことを伝える", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi({ revealCredential: vi.fn().mockRejectedValue(new ApiError("vault_failed", 500, null)) })} kind="password" />);
    const form = await openEdit(user, "office-vm", "Edit account password");

    expect(within(form).getByRole("alert")).toHaveTextContent(/^The saved value could not be shown\.$/);
  });

  it("追加でセットアップキーが誤っていると、その理由を伝える", async () => {
    const user = userEvent.setup();
    render(<SecretsPanel api={buildApi({ storeCredential: vi.fn().mockRejectedValue(new ApiError("invalid_totp", 400, null)) })} kind="totp" />);
    await user.click(await screen.findByRole("button", { name: "Add" }));
    const form = screen.getByRole("region", { name: "Add a one-time password" });
    await user.type(within(form).getByLabelText("Name"), "github");
    await user.type(within(form).getByLabelText("Base32 setup key or otpauth URI"), "1189!!");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("The setup key could not be read. Enter a Base32 setup key or an otpauth URI.")).toBeVisible();
  });

  it("Vaultを読み込めないと理由を文で伝え、もう一度試して読み込めると、その知らせを消す", async () => {
    const user = userEvent.setup();
    const passwordVault = vi.fn()
      .mockRejectedValueOnce(new ApiError("request_failed", 500, null))
      .mockResolvedValue(vaultStatus());
    render(<SecretsPanel api={buildApi({ passwordVault })} kind="password" />);
    expect(await screen.findByText("The vault could not be read.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("article", { name: "office-vm" })).toBeVisible();
    expect(screen.queryByText("The vault could not be read.")).not.toBeInTheDocument();
  });

  it("asks before the edit of a changed password is closed, another is opened, or the page is left", async () => {
    const user = userEvent.setup();
    const navigation = captureNavigationBlocker();
    render(<SecretsPanel api={buildApi()} kind="password" onNavigationBlockerChange={navigation.onNavigationBlockerChange} onNavigateLocation={vi.fn()} />);
    const menu = await openRowMenu(user, "office-vm");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));
    const form = await screen.findByRole("region", { name: "Edit account password" });
    const value = await within(form).findByLabelText("Password");
    expect(navigation.tryNavigate("/connections")).toBe(true);

    await user.type(value, "x");
    await user.click(within(form).getByRole("button", { name: "Close" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep editing" }));
    expect(value).toHaveValue("original-passwordx");
    expect(navigation.tryNavigate("/connections")).toBe(false);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep editing" }));

    await user.click(within(form).getByRole("button", { name: "Close" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("region", { name: "Edit account password" })).not.toBeInTheDocument();
  });

  it("uses the same edit form for a named key passphrase", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="key_passphrase" />);

    const menu = await openRowMenu(user, "build-key");
    await user.click(within(menu).getByRole("menuitem", { name: "Edit" }));

    const form = await screen.findByRole("region", { name: "Edit key passphrase" });
    expect(await within(form).findByLabelText("Name")).toHaveValue("build-key");
    expect(within(form).getByLabelText("Key passphrase")).toHaveValue("original-passphrase");
    expect(api.revealCredential).toHaveBeenCalledWith("key_passphrase", "build-key");
  });

  it("removes a passphrase kept for one key through its key, after asking", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="key_passphrase" />);

    const menu = await openRowMenu(user, "keys/id_owned");
    expect(within(menu).queryByRole("menuitem", { name: "Edit" })).not.toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const confirmation = await screen.findByRole("dialog", { name: "Delete id_owned?" });
    await user.click(within(confirmation).getByRole("button", { name: "Delete it" }));

    await waitFor(() => expect(api.unassignCredential).toHaveBeenCalledWith("key_passphrase", "keys/id_owned"));
  });

  it("keeps a credential whose deletion is cancelled", async () => {
    const user = userEvent.setup();
    const api = buildApi();
    render(<SecretsPanel api={api} kind="password" />);

    const menu = await openRowMenu(user, "office-vm");
    await user.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const confirmation = await screen.findByRole("dialog", { name: "Delete office-vm?" });
    await user.click(within(confirmation).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.deleteCredential).not.toHaveBeenCalled();
  });

  it("says what still uses a credential the server refused to delete", async () => {
    const user = userEvent.setup();
    const api = buildApi({
      deleteCredential: vi.fn().mockRejectedValue(new ApiError("credential_in_use", 409, null)),
    });
    render(<SecretsPanel api={api} kind="password" />);

    const menu = await openRowMenu(user, "office-vm");
    await user.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const confirmation = await screen.findByRole("dialog", { name: "Delete office-vm?" });
    await user.click(within(confirmation).getByRole("button", { name: "Delete it" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/still assigned/i);
  });

  it("offers to unlock rather than showing an empty list", async () => {
    const api = buildApi({
      passwordVault: vi.fn().mockResolvedValue(vaultStatus({ unlocked: false })),
      credentials: vi.fn(),
    });
    render(<SecretsPanel api={api} kind="password" />);

    expect(await screen.findByLabelText("Master password")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Account passwords" })).not.toBeInTheDocument();
    expect(api.credentials).not.toHaveBeenCalled();
  });
});

it("does not offer manual locking for a passwordless vault", async () => {
  const api = buildApi({ passwordVault: vi.fn().mockResolvedValue(vaultStatus({ passwordless: true })) });
  render(<SecretsPanel api={api} kind="password" />);
  await screen.findByText("office-vm");
  expect(screen.queryByRole("button", { name: "Lock sshc" })).not.toBeInTheDocument();
});

it("does not show a lock screen when protection was removed before the lock request", async () => {
  const api = buildApi({ lockVault: vi.fn().mockResolvedValue(vaultStatus({ passwordless: true })) });
  const onLock = vi.fn();
  render(<SecretsPanel api={api} kind="password" onLock={onLock} />);
  await userEvent.click(await screen.findByRole("button", { name: "Lock sshc" }));
  await waitFor(() => expect(api.lockVault).toHaveBeenCalled());
  expect(onLock).not.toHaveBeenCalled();
});

it("OTPの割り当て方は、接続先の画面にある名前で案内する", async () => {
  render(<LanguageProvider initial="ja"><SecretsPanel api={buildApi()} kind="totp" /></LanguageProvider>);

  const guidance = await screen.findByText(/接続先への割り当ては/);

  expect(guidance).toHaveTextContent(`［${ja["conn.areaBasic"]}］の［${ja["conn.basicTOTP"]}］`);
});

it.each([
  ["password", "アカウントパスワードはまだありません", "アカウントパスワードを追加"],
  ["key_passphrase", "鍵パスフレーズはまだありません", "鍵パスフレーズを追加"],
  ["totp", "ワンタイムパスワードはまだありません", "ワンタイムパスワードを追加"],
] as const)("何も無いとき（%s）は、何のページかと追加のボタンを示し、使い方は出さない", async (kind, heading, add) => {
  const user = userEvent.setup();
  const credentials = vi.fn().mockResolvedValue({ credentials: [], dedicatedKeyPassphrases: [], keyHostUsageComplete: true });
  render(<LanguageProvider initial="ja"><SecretsPanel api={buildApi({ credentials })} kind={kind} /></LanguageProvider>);

  expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
  expect(screen.queryByText(/コードを押すとコピーします/)).toBeNull();

  await user.click(screen.getByRole("button", { name: add }));
  expect(screen.getByRole("region", { name: add })).toBeVisible();
  expect(screen.queryByRole("heading", { name: heading })).toBeNull();
});

it("追加する認証情報を入力中にロックすると、消えることを伝える", async () => {
  const user = userEvent.setup();
  render(<SecretsPanel api={buildApi()} kind="password" />);
  await user.click(await screen.findByRole("button", { name: "Add" }));
  expect(holdDraftsForLock()).toBe("nothing");

  await user.type(screen.getByLabelText("Password"), "x");

  expect(holdDraftsForLock()).toBe("changes");
});
