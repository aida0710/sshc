import { createRef } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/context";
import { TerminalQuickCommands } from "./TerminalQuickCommands";

const mocks = vi.hoisted(() => ({
  library: vi.fn(),
  create: vi.fn(),
  preview: vi.fn(),
  dispatch: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock("../snippets/api", async () => {
  const actual = await vi.importActual<typeof import("../snippets/api")>("../snippets/api");
  return { ...actual, snippetsApi: { ...actual.snippetsApi, library: mocks.library, create: mocks.create } };
});
vi.mock("./commands/commandApi", () => ({ terminalCommandApi: { preview: mocks.preview, dispatch: mocks.dispatch } }));
vi.mock("../ui/clipboard", () => ({ clipboard: { readText: vi.fn(), writeText: mocks.writeText } }));

const session = {
  id: "session-one",
  kind: "ssh" as const, workspaceId: "default",
  alias: "edge",
  title: "edge",
  state: "connected" as const,
  problem: "",
  startedAt: "2026-08-29T00:00:00Z",
};

describe("TerminalQuickCommands", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.library.mockResolvedValue({
      startup: [],
      snippets: [{ id: "one", name: "Status", description: "Show status", command: "systemctl status {{unit}}", variables: [{ name: "unit", type: "string", required: true }], createdAt: "", updatedAt: "" }],
    });
    mocks.preview.mockResolvedValue({
      snippetId: "one", evidence: "e", reviewEvidence: "r", actionToken: "t", actionExpiresAt: "",
      targets: [{ targetId: "session-one", sessionId: "session-one", alias: "edge", title: "edge", command: "systemctl status sshd" }],
    });
    mocks.writeText.mockResolvedValue(undefined);
    mocks.dispatch.mockResolvedValue({ results: [] });
    mocks.create.mockResolvedValue({ id: "saved", name: "Deploy", command: "deploy --dry-run", variables: [], createdAt: "", updatedAt: "" });
  });

  it("takes focus when opened, keeps Tab inside, and returns focus to the opener on Escape", async () => {
    const user = userEvent.setup();
    const opener = createRef<HTMLButtonElement>();
    const onClose = vi.fn();
    const view = render(
      <LanguageProvider>
        <button ref={opener} type="button">More</button>
        <TerminalQuickCommands session={session} onClose={onClose} onCopied={() => undefined} returnFocusRef={opener} />
        <textarea aria-label="Terminal input" />
      </LanguageProvider>,
    );
    const dialog = screen.getByRole("dialog", { name: "Quick Commands" });
    expect(dialog).toHaveFocus();
    await screen.findByRole("option", { name: "Status" });

    for (let step = 0; step < 12; step += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    view.rerender(
      <LanguageProvider>
        <button ref={opener} type="button">More</button>
        <textarea aria-label="Terminal input" />
      </LanguageProvider>,
    );
    await waitFor(() => expect(opener.current).toHaveFocus());
  });

  it("previews an expanded snippet and inserts it without submitting", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.type(screen.getByRole("textbox"), "sshd");
    await userEvent.click(screen.getByRole("button", { name: "Preview execution" }));
    expect(await screen.findByText("systemctl status sshd")).toBeVisible();
    expect(screen.getByText(/a password or passphrase prompt/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    expect(mocks.preview).toHaveBeenNthCalledWith(2, expect.objectContaining({
      snippetId: "one", issueAction: true, submit: false, expectedReviewEvidence: "r", inputs: { unit: "sshd" }, targets: [{ targetId: "session-one", sessionId: "session-one" }],
    }));
    expect(mocks.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ evidence: "e", actionToken: "t" }),
      expect.objectContaining({ snippetId: "one", inputs: { unit: "sshd" } }),
      false,
    );
  });

  it("sends no value for a boolean put back to its default, so the engine uses the default", async () => {
    mocks.library.mockResolvedValue({
      startup: [],
      snippets: [{ id: "one", name: "Logs", description: "", command: "journalctl --follow={{follow}}", variables: [{ name: "follow", type: "boolean", required: false, default: "false" }] }],
    });
    const user = userEvent.setup();
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    const follow = await screen.findByRole("combobox", { name: "follow" });

    await user.selectOptions(follow, "true");
    await user.selectOptions(follow, "Use default (false)");
    await user.click(screen.getByRole("button", { name: "Preview execution" }));

    expect(mocks.preview).toHaveBeenCalledWith(expect.objectContaining({ snippetId: "one", inputs: {} }));
  });

  it("inserts a snippet without variables at once, showing its text and sending it unsubmitted", async () => {
    mocks.library.mockResolvedValue({
      startup: [],
      snippets: [{ id: "one", name: "Disk", description: "", command: "df -h", variables: [] }],
    });
    const onClose = vi.fn();
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={onClose} onCopied={() => undefined} /></LanguageProvider>);

    expect(await screen.findByText("df -h")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.preview).toHaveBeenNthCalledWith(2, expect.objectContaining({ issueAction: true, submit: false, expectedReviewEvidence: "r" }));
    expect(mocks.dispatch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ snippetId: "one" }), false);
  });

  it("keeps the panel open and says why when the engine refuses to insert", async () => {
    mocks.library.mockResolvedValue({
      startup: [],
      snippets: [{ id: "one", name: "Two lines", description: "", command: "a\nb", variables: [] }],
    });
    mocks.dispatch.mockRejectedValue(new ApiError("terminal_command_insert_unsafe", 422, null));
    const onClose = vi.fn();
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={onClose} onCopied={() => undefined} /></LanguageProvider>);

    await userEvent.click(await screen.findByRole("button", { name: "Insert" }));

    expect(await screen.findByText(/cannot be inserted without running them/u)).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks for a review first when the snippet has variables", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });

    expect(screen.queryByRole("button", { name: "Insert" })).toBeNull();
    expect(screen.getByRole("button", { name: "Preview execution" })).toBeVisible();
  });

  it("copies only the server-expanded command and says it was copied", async () => {
    const onCopied = vi.fn();
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={onCopied} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.type(screen.getByRole("textbox"), "sshd");
    await userEvent.click(screen.getByRole("button", { name: "Preview execution" }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy" }));
    expect(mocks.writeText).toHaveBeenCalledWith("systemctl status sshd");
    await waitFor(() => expect(onCopied).toHaveBeenCalledTimes(1));
  });

  it("issues an action token only when run is chosen and never reveals the command", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.type(screen.getByRole("textbox"), "sshd");
    await userEvent.click(screen.getByRole("button", { name: "Preview execution" }));
    await userEvent.click(await screen.findByRole("button", { name: "Run" }));
    expect(mocks.preview).toHaveBeenNthCalledWith(1, expect.objectContaining({ issueAction: false }));
    expect(mocks.preview).toHaveBeenNthCalledWith(2, expect.objectContaining({ issueAction: true, submit: true, expectedReviewEvidence: "r" }));
    expect(mocks.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ evidence: "e", actionToken: "t" }),
      expect.objectContaining({ snippetId: "one", inputs: { unit: "sshd" } }),
      true,
    );
    expect(mocks.preview).toHaveBeenCalledTimes(2);
  });

  it("refreshes a changed preview and requires another click before delivery", async () => {
    const oldPreview = {
      snippetId: "one", evidence: "old-e", reviewEvidence: "old-r", actionToken: "", actionExpiresAt: "",
      targets: [{ targetId: "session-one", sessionId: "session-one", alias: "edge", title: "edge", command: "systemctl status sshd" }],
    };
    const updatedPreview = {
      snippetId: "one", evidence: "new-e", reviewEvidence: "new-r", actionToken: "", actionExpiresAt: "",
      targets: [{ targetId: "session-one", sessionId: "session-one", alias: "edge", title: "edge", command: "curl example.invalid" }],
    };
    mocks.preview
      .mockResolvedValueOnce(oldPreview)
      .mockRejectedValueOnce(new ApiError("terminal_command_preview_changed", 409, null))
      .mockResolvedValueOnce(updatedPreview);

    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.type(screen.getByRole("textbox"), "sshd");
    await userEvent.click(screen.getByRole("button", { name: "Preview execution" }));
    await userEvent.click(await screen.findByRole("button", { name: "Run" }));

    expect(await screen.findByText("curl example.invalid")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("The snippet or pane changed");
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("explains a refused preview in words instead of showing the failure code", async () => {
    mocks.preview.mockRejectedValueOnce(new ApiError("terminal_command_too_large", 400, null));

    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.type(screen.getByRole("textbox"), "sshd");
    await userEvent.click(screen.getByRole("button", { name: "Preview execution" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The command is too long to send.");
    expect(screen.queryByText(/terminal_command_too_large/)).not.toBeInTheDocument();
  });

  it("adds a snippet typed in the panel when nothing is selected in the terminal", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save snippet" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Deploy");
    await userEvent.type(screen.getByRole("textbox", { name: "Command" }), "deploy --dry-run");
    await userEvent.click(screen.getByRole("button", { name: "Save snippet" }));

    expect(mocks.create).toHaveBeenCalledWith({ name: "Deploy", command: "deploy --dry-run", description: "", variables: [] });
    expect(await screen.findByText("Snippet saved.")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Saved snippet" })).toHaveValue("saved");
  });

  it("スニペットの名前の欄でEnterを押すと保存し、保存中にもう一度押しても、2回目は保存しない", async () => {
    mocks.create.mockReturnValue(new Promise(() => undefined));
    render(<LanguageProvider><TerminalQuickCommands session={session} initialCommand="deploy --dry-run" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));

    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Deploy{Enter}{Enter}");

    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({ name: "Deploy", command: "deploy --dry-run", description: "", variables: [] });
  });

  it("スニペットのコマンドの欄でEnterを押すと、保存せずに改行する", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Deploy");

    await userEvent.type(screen.getByRole("textbox", { name: "Command" }), "cd /srv{Enter}./deploy");

    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("cd /srv\n./deploy");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("スニペットを追加する欄では、保存するボタンを、キャンセルより右に置く", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));

    const buttons = screen.getByRole("button", { name: "Save snippet" }).parentElement!;
    expect(within(buttons).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Save snippet"]);
  });

  it("starts the command from the text selected in the terminal, and saves it as it was edited", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} initialCommand="deploy --dry-run" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    const command = screen.getByRole("textbox", { name: "Command" });
    expect(command).toHaveValue("deploy --dry-run");
    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Deploy");
    await userEvent.type(command, " --verbose");
    await userEvent.click(screen.getByRole("button", { name: "Save snippet" }));

    expect(mocks.create).toHaveBeenCalledWith({ name: "Deploy", command: "deploy --dry-run --verbose", description: "", variables: [] });
  });

  // sshcエンジンは、定義に無い {{name}} のあるコマンドを断る。
  it("declares each {{name}} written in the command as a required string variable", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Restart");
    fireEvent.change(screen.getByRole("textbox", { name: "Command" }), { target: { value: "systemctl restart {{unit}} && systemctl status {{unit}}" } });
    await userEvent.click(screen.getByRole("button", { name: "Save snippet" }));

    expect(mocks.create).toHaveBeenCalledWith({
      name: "Restart", command: "systemctl restart {{unit}} && systemctl status {{unit}}", description: "",
      variables: [{ name: "unit", type: "string", required: true }],
    });
  });

  it("keeps the typed name and command and says why when the engine refuses the snippet", async () => {
    mocks.create.mockRejectedValue(new ApiError("invalid_snippet", 400, null));
    render(<LanguageProvider><TerminalQuickCommands session={session} initialCommand="deploy --now" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Deploy");
    await userEvent.click(screen.getByRole("button", { name: "Save snippet" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The snippet or its variables have values that cannot be used.");
    expect(screen.getByRole("textbox", { name: "Snippet name" })).toHaveValue("Deploy");
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("deploy --now");
  });

  it("変数の指定として読めない {{ のあるコマンドは、保存を止めて理由をコマンドの欄の下に出す", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} initialCommand="docker ps --format '{{.Names}}'" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Snippet name" }), "Containers");

    expect(screen.getByRole("textbox", { name: "Command" })).toHaveAccessibleDescription(/can only mark a variable/);
    expect(screen.getByRole("button", { name: "Save snippet" })).toBeDisabled();
  });

  it("値の無い変数があると、確認せずに、その変数の欄へ移って理由を出す", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    const unit = await screen.findByRole("textbox", { name: "unit" });
    await userEvent.click(screen.getByRole("button", { name: "Preview execution" }));

    expect(mocks.preview).not.toHaveBeenCalled();
    expect(unit).toHaveFocus();
    expect(unit).toHaveAccessibleDescription("Enter a value for unit.");
  });

  it.each([
    { reason: "長すぎる", typed: "踏".repeat(33), message: /up to 96 characters, or 32 in Japanese/ },
    { reason: "双方向制御文字のある", typed: "ops\u202edunlin", message: /bidirectional control characters/ },
  ])("$reasonスニペット名は、保存を止めて理由を名前の欄の下に出す", async ({ typed, message }) => {
    render(<LanguageProvider><TerminalQuickCommands session={session} initialCommand="uptime" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    const name = screen.getByRole("textbox", { name: "Snippet name" });
    fireEvent.change(name, { target: { value: typed } });

    expect(name).toHaveAccessibleDescription(message);
    expect(screen.getByRole("button", { name: "Save snippet" })).toBeDisabled();
  });

  it("puts the typed snippet away when adding is cancelled, and starts from the selection again", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} initialCommand="uptime" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Command" }), " -p");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox", { name: "Command" })).not.toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Add snippet" }));
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("uptime");
  });

  describe("スニペットを1つ選んで開くとき", () => {
    beforeEach(() => mocks.library.mockResolvedValue({
      startup: [],
      snippets: [
        { id: "one", name: "Status", command: "systemctl status", variables: [], createdAt: "", updatedAt: "" },
        { id: "two", name: "Uptime", command: "uptime", variables: [], createdAt: "", updatedAt: "" },
      ],
    }));

    it("そのスニペットが選ばれている", async () => {
      render(<LanguageProvider><TerminalQuickCommands session={session} initialSnippetId="two" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
      expect(await screen.findByRole("combobox", { name: "Saved snippet" })).toHaveValue("two");
      expect(screen.getByText("uptime", { selector: "pre" })).toBeInTheDocument();
    });

    it("もう無いスニペットなら、一覧の先頭が選ばれている", async () => {
      render(<LanguageProvider><TerminalQuickCommands session={session} initialSnippetId="gone" onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
      expect(await screen.findByRole("combobox", { name: "Saved snippet" })).toHaveValue("one");
    });
  });

  it("opens the chosen snippet in Snippets, where its description and variables are edited, and closes the panel", async () => {
    const onOpenSnippet = vi.fn();
    const onClose = vi.fn();
    render(<LanguageProvider><TerminalQuickCommands session={session} onOpenSnippet={onOpenSnippet} onClose={onClose} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });
    await userEvent.click(screen.getByRole("button", { name: "Edit in Snippets" }));

    expect(onOpenSnippet).toHaveBeenCalledExactlyOnceWith("one");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers no way to Snippets where the screen cannot open it", async () => {
    render(<LanguageProvider><TerminalQuickCommands session={session} onClose={() => undefined} onCopied={() => undefined} /></LanguageProvider>);
    await screen.findByRole("option", { name: "Status" });

    expect(screen.queryByRole("button", { name: "Edit in Snippets" })).not.toBeInTheDocument();
  });
});
