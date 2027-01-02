import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { holdDraftsForLock } from "../routing/draftsAcrossLock";
import { lockableRoute } from "../testing/lockableRoute";
import { withRoute } from "../testing/withRoute";
import { ConfigExplorer as ConfigExplorerPage } from "./ConfigExplorer";
import { ApiError } from "../api/client";
import { configApi } from "../api/config";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { ToastProvider } from "../ui/ToastProvider";
import { WithDeletionUndo } from "../testing/deletionUndo";
import { UndoneDeletionsContext } from "../undo/deletionUndoContext";

const ConfigExplorer = withRoute(ConfigExplorerPage);
const LockableConfigExplorer = lockableRoute(ConfigExplorerPage);

vi.mock("../api/config", async () => {
  const actual = await vi.importActual<typeof import("../api/config")>("../api/config");
  return { ...actual, configApi: { overview: vi.fn(), unincludedFiles: vi.fn(), file: vi.fn(), preview: vi.fn(), save: vi.fn(), createFile: vi.fn(), undoChange: vi.fn() } };
});

const overview = {
  entry: { path: "config", absolute: "/home/tester/.ssh/config" },
  files: [
    {
      file: { path: "config", absolute: "/home/tester/.ssh/config" },
      editable: true,
      loads: 1,
      includes: [{
        line: 2,
        pattern: "conf.d/*.conf",
        matches: [{ path: "conf.d/10-home.conf", absolute: "/home/tester/.ssh/conf.d/10-home.conf" }],
      }, {
        line: 3,
        pattern: "connections/dunlin/high-performance-computing/*.conf",
        condition: "Host mado-office-with-a-long-condition",
        matches: [{
          path: "connections/dunlin/high-performance-computing/mado-office.conf",
          absolute: "/home/tester/.ssh/connections/dunlin/high-performance-computing/mado-office.conf",
        }],
      }],
    },
    { file: { path: "conf.d/10-home.conf", absolute: "/home/tester/.ssh/conf.d/10-home.conf" }, editable: true, loads: 1 },
    { file: { absolute: "/etc/ssh/ssh_config", external: true }, editable: false, loads: 1 },
  ],
  hosts: [],
  metadata: { schemaVersion: 10, presets: [{ id: "default" }] },
  diagnostics: [{ severity: "warning", code: "include_no_match", path: "config", line: 2, detail: "conf.d/*.conf" }],
  notices: [],
};

// chooseFileAction opens the "…" menu of the open file and chooses one of its actions.
async function chooseFileAction(user: ReturnType<typeof userEvent.setup>, path: string, action: string) {
  await user.click(await screen.findByRole("button", { name: `Actions for ${path}` }));
  await user.click(screen.getByRole("menuitem", { name: action }));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/config");
  vi.clearAllMocks();
  vi.mocked(configApi.overview).mockResolvedValue(overview as never);
  vi.mocked(configApi.unincludedFiles).mockResolvedValue([]);
  vi.mocked(configApi.file).mockImplementation(async (path) => ({
    file: { path, absolute: `/home/tester/.ssh/${path}` },
    contents: path === "config" ? "Include conf.d/*.conf\n" : "Host nas\n\tUser aida\n",
    digest: "digest",
    editable: true,
    exists: true,
  }));
});

describe("ConfigExplorer", () => {
  it("reports the pending file load while another file opens", async () => {
    const user = userEvent.setup();
    let complete: (() => void) | undefined;
    render(<ConfigExplorer />);
    await screen.findByLabelText(/File text.*config/);
    vi.mocked(configApi.file).mockImplementationOnce((path) => new Promise((resolve) => {
      complete = () => resolve({
        file: { path, absolute: `/home/tester/.ssh/${path}` },
        contents: "Host next\n", digest: "next", editable: true, exists: true,
      });
    }));
    await user.click(screen.getByRole("button", { name: "conf.d/10-home.conf" }));
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByLabelText(/File text/)).not.toBeInTheDocument();
    complete?.();
    expect(await screen.findByLabelText(/File text.*conf\.d/)).toHaveValue("Host next\n");
  });

  it("opens the entry file by default instead of leaving the editor empty", async () => {
    render(<ConfigExplorer />);

    await waitFor(() => expect(configApi.file).toHaveBeenCalledWith("config"));
    expect(await screen.findByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\n");
  });

  it("keeps the latest file selection when the automatic entry load returns late", async () => {
    let finishEntry: ((value: unknown) => void) | undefined;
    vi.mocked(configApi.file).mockImplementation((path) => {
      if (path === "config") {
        return new Promise((resolve) => {
          finishEntry = resolve;
        }) as never;
      }
      return Promise.resolve({
        file: { path, absolute: `/home/tester/.ssh/${path}` },
        contents: "Host nas\n\tUser aida\n",
        digest: "digest",
        editable: true,
        exists: true,
      });
    });
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    expect(await screen.findByLabelText(/File text.*conf\.d\/10-home\.conf/)).toBeInTheDocument();

    finishEntry?.({
      file: { path: "config", absolute: "/home/tester/.ssh/config" },
      contents: "Include conf.d/*.conf\n",
      digest: "entry-digest",
      editable: true,
      exists: true,
    });
    await waitFor(() =>
      expect(screen.getByLabelText(/File text.*conf\.d\/10-home\.conf/)).toBeInTheDocument(),
    );
    expect(screen.queryByLabelText(/File text — config\./)).not.toBeInTheDocument();
  });

  it("ロックのあいだに「戻る」を押しても、解除したあとに編集中のファイルと文を開いたままにする", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LockableConfigExplorer locked={false} />);
    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await user.type(await screen.findByLabelText(/File text.*conf\.d/), "# half written");
    holdDraftsForLock();
    rerender(<LockableConfigExplorer locked />);
    act(() => window.history.back());
    await waitFor(() => expect(window.location.search).toBe(""));

    rerender(<LockableConfigExplorer locked={false} />);
    await waitFor(() => expect(window.location.search).toBe("?file=conf.d%2F10-home.conf"));

    expect((await screen.findByLabelText<HTMLTextAreaElement>(/File text.*conf\.d/)).value).toContain("# half written");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ロックの前から残した下書きを破棄したあとは、ほかのファイルを開ける", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LockableConfigExplorer locked={false} />);
    await user.type(await screen.findByLabelText(/File text.*config/), "# half written");
    holdDraftsForLock();
    rerender(<LockableConfigExplorer locked />);

    rerender(<LockableConfigExplorer locked={false} />);
    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));

    expect(await screen.findByLabelText(/File text.*conf\.d/)).toHaveValue("Host nas\n\tUser aida\n");
  });

  it("shows the include hierarchy, the reference graph and the diagnostics", async () => {
    render(<ConfigExplorer />);

    expect(await screen.findByRole("button", { name: "config" })).toBeInTheDocument();
    expect(screen.getByText("conf.d/*.conf")).toBeInTheDocument();
    expect(screen.getByText("No file matches this Include: conf.d/*.conf (config:2)")).toBeInTheDocument();
  });

  it("どのIncludeからも読まれないファイルを、件数とフォルダを添えて並べ、選ぶと開いて編集できる", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.unincludedFiles).mockResolvedValue(["drafts/30-lab.conf", "old.conf"]);
    render(<ConfigExplorer />);

    const section = (await screen.findByText("Files not included: 2")).closest("details")!;
    const rows = within(section).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual(["30-lab.confdrafts/", "old.conf"]);

    await user.click(within(section).getByRole("button", { name: "drafts/30-lab.conf" }));

    const editor = await screen.findByLabelText(/File text.*drafts\/30-lab\.conf/);
    expect(editor).toBeEnabled();
    expect(within(section).getByRole("button", { name: "drafts/30-lab.conf" })).toHaveAttribute("aria-current", "true");
  });

  // openUnincludedFile は、どの Include からも読まれない drafts/30-lab.conf を開いて、Include に追加する操作を待つ。
  async function openUnincludedFile(user: ReturnType<typeof userEvent.setup>) {
    vi.mocked(configApi.unincludedFiles).mockResolvedValue(["drafts/30-lab.conf", "old.conf"]);
    vi.mocked(configApi.preview).mockResolvedValue({
      operation: "config.include_add",
      diffs: [{ path: "config", lines: [{ op: "insert", text: "Include drafts/30-lab.conf", newLine: 2 }] }],
    });
    render(<ToastProvider><ConfigExplorer /></ToastProvider>);
    await user.click(await screen.findByRole("button", { name: "drafts/30-lab.conf" }));
    return screen.findByLabelText(/File text.*drafts\/30-lab\.conf/);
  }

  it("Includeされていないファイルは、~/.ssh/configの差分を確かめてから保存すると、Include階層へ移る", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockImplementation(async () => {
      vi.mocked(configApi.unincludedFiles).mockResolvedValue(["old.conf"]);
      return { transactionId: "t1", written: ["config"], preview: { operation: "config.include_add", diffs: [] } };
    });
    await openUnincludedFile(user);

    await chooseFileAction(user, "drafts/30-lab.conf", "Add to Include");

    expect(await screen.findByText("+ Include drafts/30-lab.conf")).toBeInTheDocument();
    expect(configApi.preview).toHaveBeenCalledWith({ kind: "include_add", path: "drafts/30-lab.conf" });
    expect(configApi.save).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Added drafts/30-lab.conf to Include.")).toBeInTheDocument();
    expect(configApi.save).toHaveBeenCalledWith({ kind: "include_add", path: "drafts/30-lab.conf" });
    expect(await screen.findByText("Files not included: 1")).toBeInTheDocument();
    expect(screen.queryByText("+ Include drafts/30-lab.conf")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for drafts/30-lab.conf" }));
    expect(screen.queryByRole("menuitem", { name: "Add to Include" })).not.toBeInTheDocument();
  });

  it("Includeに追加する差分を破棄すると、何も保存せずに閉じる", async () => {
    const user = userEvent.setup();
    await openUnincludedFile(user);
    await chooseFileAction(user, "drafts/30-lab.conf", "Add to Include");
    await screen.findByText("+ Include drafts/30-lab.conf");

    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(screen.queryByText("+ Include drafts/30-lab.conf")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(configApi.save).not.toHaveBeenCalled();
  });

  it("Includeに追加する差分を見ているあいだに本文を編集すると、［保存］は本文の保存になる", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({ transactionId: "t1", written: [], preview: { operation: "config.file_raw", diffs: [] } });
    const editor = await openUnincludedFile(user);
    await chooseFileAction(user, "drafts/30-lab.conf", "Add to Include");
    await screen.findByText("+ Include drafts/30-lab.conf");

    await user.type(editor, "x");
    expect(screen.queryByText("+ Include drafts/30-lab.conf")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(configApi.save).toHaveBeenCalledWith(expect.objectContaining({ kind: "file_raw", path: "drafts/30-lab.conf" }));
  });

  it("Includeに追加する差分を待つあいだに別のファイルを開くと、差分を出さない", async () => {
    const user = userEvent.setup();
    await openUnincludedFile(user);
    const includeAddPreview = await configApi.preview({ kind: "include_add" });
    let answer = () => {};
    vi.mocked(configApi.preview).mockImplementation(() => new Promise((resolve) => {
      answer = () => resolve(includeAddPreview);
    }));
    await chooseFileAction(user, "drafts/30-lab.conf", "Add to Include");

    await user.click(screen.getByRole("button", { name: "old.conf" }));
    await screen.findByLabelText(/File text.*old\.conf/);
    answer();

    await waitFor(() => expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled());
    expect(screen.queryByText("+ Include drafts/30-lab.conf")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("保存していない下書きがあるあいだは、Includeに追加できない", async () => {
    const user = userEvent.setup();
    await user.type(await openUnincludedFile(user), "x");

    await user.click(screen.getByRole("button", { name: "Actions for drafts/30-lab.conf" }));

    const addToInclude = screen.getByRole("menuitem", { name: "Add to Include" });
    expect(addToInclude).toBeDisabled();
    expect(addToInclude).toHaveAttribute("title", expect.stringContaining("unsaved edits"));
  });

  it("Includeに追加できない理由を、画面の文で出す", async () => {
    const user = userEvent.setup();
    await openUnincludedFile(user);
    vi.mocked(configApi.preview).mockRejectedValue(new ApiError("unincluded_file_not_found", 409, {
      code: "unincluded_file_not_found", message: "request rejected",
    }));

    await chooseFileAction(user, "drafts/30-lab.conf", "Add to Include");

    expect(await screen.findByRole("alert")).toHaveTextContent(/no longer among the files not included/);
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("構文エラーのあるファイルは、直す行を示してIncludeに追加しない", async () => {
    const user = userEvent.setup();
    await openUnincludedFile(user);
    vi.mocked(configApi.preview).mockRejectedValue(new ApiError("config_syntax_error", 422, {
      code: "config_syntax_error", message: "request rejected", path: "drafts/30-lab.conf", line: 2, column: 11,
    }));

    await chooseFileAction(user, "drafts/30-lab.conf", "Add to Include");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "drafts/30-lab.conf has a syntax error at line 2, column 11, so it cannot be added to Include.",
    );
  });

  it("connections/の中のファイルの操作に、Includeへの追加を出さない", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.unincludedFiles).mockResolvedValue(["connections/old/mirage.conf"]);
    render(<ConfigExplorer />);
    await user.click(await screen.findByRole("button", { name: "connections/old/mirage.conf" }));

    await user.click(await screen.findByRole("button", { name: "Actions for connections/old/mirage.conf" }));

    expect(screen.getByRole("menuitem", { name: "Rename file" })).toBeEnabled();
    expect(screen.queryByRole("menuitem", { name: "Add to Include" })).not.toBeInTheDocument();
  });

  it("Includeされているファイルの操作に、Includeへの追加を出さない", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "Actions for config" }));

    expect(screen.queryByRole("menuitem", { name: "Add to Include" })).not.toBeInTheDocument();
  });

  it("新しいファイルのパスの欄に、一覧に表示される名前の条件を添える", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "Create file" }));

    expect(screen.getByLabelText("New file path")).toHaveAccessibleDescription(/If the name ends in \.conf/);
  });

  it("Includeされていないファイルが無ければ、その節を出さない", async () => {
    render(<ConfigExplorer />);

    await screen.findByRole("button", { name: "config" });
    expect(screen.queryByText(/Files not included/)).not.toBeInTheDocument();
  });

  it("Includeされていないファイルを答えない古いsshcエンジンでも、Include階層を出す", async () => {
    vi.mocked(configApi.unincludedFiles).mockRejectedValue(new ApiError("request_failed", 404, null));
    render(<ConfigExplorer />);

    expect(await screen.findByRole("button", { name: "conf.d/10-home.conf" })).toBeInTheDocument();
    expect(screen.queryByText(/Files not included/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("counts a line OpenSSH cannot read among the problems instead of saying there are none", async () => {
    vi.mocked(configApi.overview).mockResolvedValue({
      ...overview,
      diagnostics: [{ severity: "warning", code: "unknown_directive", path: "conf.d/10-home.conf", line: 3, detail: "HostNmae" }],
    } as never);
    render(<ConfigExplorer />);

    expect(await screen.findByRole("heading", { name: "Diagnostics: 1" })).toBeInTheDocument();
    // 直すまで ssh コマンドが使えないので、注意ではなくエラーとして読ませる。
    expect(screen.getByText(/^OpenSSH cannot read this line \(HostNmae\)\..*\(conf\.d\/10-home\.conf:3\)$/u)).toHaveClass("text-danger");
    expect(screen.queryByText("No configuration problems")).not.toBeInTheDocument();
  });

  it("names each file in the tree by its file name and keeps the path as its name and tooltip", async () => {
    render(<ConfigExplorer />);

    const file = await screen.findByRole("button", { name: "conf.d/10-home.conf" });
    expect(file).toHaveTextContent(/^10-home\.conf$/u);
    expect(file).toHaveAttribute("title", "conf.d/10-home.conf");
  });

  it("sums up the files and diagnostics beside the heading", async () => {
    render(<ConfigExplorer />);

    expect(await screen.findByText("Loaded files 3 · Editable 2 · Diagnostics 1")).toBeInTheDocument();
  });

  it("indents a file under the Include that reads it", async () => {
    render(<ConfigExplorer />);

    const entry = (await screen.findByRole("button", { name: "config" })).closest("li");
    const included = screen.getByRole("button", { name: "conf.d/10-home.conf" }).closest("li");
    expect(entry).toHaveStyle({ marginLeft: "0px" });
    expect(included).toHaveStyle({ marginLeft: "14px" });
  });

  it("wraps long Include paths after a slash and conditions inside the hierarchy card", async () => {
    render(<ConfigExplorer />);

    const pattern = await screen.findByText("connections/dunlin/high-performance-computing/*.conf");
    const condition = screen.getByText("inside Host mado-office-with-a-long-condition");

    expect(pattern).toHaveClass("block", "break-words");
    expect(pattern.querySelectorAll("wbr")).toHaveLength(3);
    expect(pattern.closest("div")).toHaveClass("min-w-0", "overflow-hidden");
    expect(condition).toHaveClass("block", "break-words");
  });

  it("marks a file outside ~/.ssh as read only", async () => {
    render(<ConfigExplorer />);

    expect(await screen.findByText("/etc/ssh/ssh_config")).toBeInTheDocument();
    expect(screen.getByText(/outside ~\/\.ssh/i)).toBeInTheDocument();
  });

  it("marks which file the editor is showing", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    const target = await screen.findByRole("button", { name: "conf.d/10-home.conf" });
    expect(target).toHaveAttribute("aria-current", "false");

    await user.click(target);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "conf.d/10-home.conf" })).toHaveAttribute("aria-current", "true"),
    );
    expect(screen.getByRole("button", { name: "config" })).toHaveAttribute("aria-current", "false");
  });

  it("says when the draft no longer matches what was read", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    const editor = await screen.findByLabelText(/File text/);
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();

    await user.type(editor, "\tPort 2222\n");

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("offers no file creation until a path is typed", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "Create file" }));
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();

    await user.type(screen.getByLabelText("New file path"), "conf.d/30-lab.conf");

    expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
  });

  it("creates a folder typed from ~/.ssh in ~/.ssh instead of nesting another ~ inside it", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["conf.d"], preview: { operation: "config.directory_create", diffs: [] },
    });
    render(<ConfigExplorer />);

    await chooseFileAction(user, "config", "Create directory");
    await user.type(screen.getByLabelText("Directory path"), "~/.ssh/conf.d");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({ kind: "directory_create", path: "conf.d" }));
  });

  it("explains a path outside ~/.ssh under the field and sends nothing", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await chooseFileAction(user, "config", "Create directory");
    const field = screen.getByLabelText("Directory path");
    await user.type(field, "~/notes");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Paths outside ~/.ssh cannot be used.");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(configApi.save).not.toHaveBeenCalled();
    await user.type(field, "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renames a file to a path typed from ~/.ssh and refuses one outside it", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["conf.d/11-home.conf"], preview: { operation: "config.file_rename", diffs: [] },
    });
    render(<ConfigExplorer />);
    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await chooseFileAction(user, "conf.d/10-home.conf", "Rename file");
    const field = screen.getByLabelText("New path");

    await user.type(field, "~/other.conf");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Paths outside ~/.ssh cannot be used.");
    expect(configApi.save).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, "~/.ssh/conf.d/11-home.conf");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith(expect.objectContaining({
      kind: "file_rename", path: "conf.d/10-home.conf", destinationPath: "conf.d/11-home.conf",
    })));
  });

  it("edits a whole file and saves it with the loaded base", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["conf.d/10-home.conf"], preview: { operation: "config.file_raw", diffs: [] },
    });

    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    const editor = await screen.findByLabelText(/File text/);
    await user.clear(editor);
    await user.type(editor, "Host nas\n\tUser root\n");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
      kind: "file_raw",
      path: "conf.d/10-home.conf",
      base: "Host nas\n\tUser aida\n",
      raw: "Host nas\n\tUser root\n",
    }));
  });

  it("shows Save working until the save is answered, and holds the other file actions meanwhile", async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    vi.mocked(configApi.save).mockImplementation(() => new Promise((resolve) => {
      answer = () => resolve({
        transactionId: "t1", written: ["conf.d/10-home.conf"], preview: { operation: "config.file_raw", diffs: [] },
      });
    }));
    render(<ToastProvider><ConfigExplorer /></ToastProvider>);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await user.type(await screen.findByLabelText(/File text/), "\tPort 2222\n");
    const save = screen.getByRole("button", { name: "Save" });
    await user.click(save);

    expect(save).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Preview" })).not.toHaveAttribute("aria-busy");
    await user.click(save);
    expect(configApi.save).toHaveBeenCalledTimes(1);
    answer();
    expect(await screen.findByText("Saved conf.d/10-home.conf.")).toBeInTheDocument();
  });

  it("says a directory was created, because the file list does not show directories", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["conf.d/eu"], preview: { operation: "config.directory_create", diffs: [] },
    });
    render(<ToastProvider><ConfigExplorer /></ToastProvider>);

    await chooseFileAction(user, "config", "Create directory");
    await user.type(screen.getByLabelText("Directory path"), "conf.d/eu");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByText("Created the directory conf.d/eu.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Directory path")).not.toBeInTheDocument();
  });

  it("highlights a file row that can be opened when the pointer rests on it, but not one outside ~/.ssh", async () => {
    render(<ConfigExplorer />);

    const openable = (await screen.findByRole("button", { name: "conf.d/10-home.conf" })).closest("li");
    const external = screen.getByText("/etc/ssh/ssh_config").closest("li");
    expect(openable?.className).toContain("hover:bg-hover");
    expect(external?.className).not.toContain("hover:");
  });

  it("offers to undo deleting a file, and undoing asks the engine to undo that change and reads the files again", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t-delete", written: ["conf.d/10-home.conf"], undoSeconds: 30,
      preview: { operation: "config.file_delete", diffs: [] },
    });
    vi.mocked(configApi.undoChange).mockResolvedValue({ transactionId: "t-undo", written: ["conf.d/10-home.conf"] });
    render(<WithDeletionUndo><ConfigExplorer /></WithDeletionUndo>);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await screen.findByLabelText(/File text/);
    await chooseFileAction(user, "conf.d/10-home.conf", "Delete file");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete it" }));
    const readsBeforeUndo = vi.mocked(configApi.overview).mock.calls.length;

    const notice = (await screen.findByRole("button", { name: "Undo" })).closest("[data-deletion-undo-toast]");
    expect(notice).toHaveTextContent("Deleted conf.d/10-home.conf.");
    expect(notice).not.toHaveTextContent("History");
    await user.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(configApi.undoChange).toHaveBeenCalledWith("t-delete"));
    await waitFor(() => expect(vi.mocked(configApi.overview).mock.calls.length).toBeGreaterThan(readsBeforeUndo));
    expect(await screen.findByText("Deletion undone.")).toBeInTheDocument();
  });

  describe("when a deletion made on another screen is undone here", () => {
    const explorer = (undoneDeletions: number) => (
      <UndoneDeletionsContext.Provider value={undoneDeletions}><ConfigExplorer /></UndoneDeletionsContext.Provider>
    );
    // undoRestores は、取り消しで、開いている config に消した Host が戻ったことにする。
    function undoRestores(contents: string) {
      vi.mocked(configApi.file).mockResolvedValue({
        file: { path: "config", absolute: "/home/tester/.ssh/config" }, contents, digest: "restored", editable: true, exists: true,
      });
    }

    it("reads the open file again", async () => {
      const { rerender } = render(explorer(0));
      expect(await screen.findByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\n");

      undoRestores("Include conf.d/*.conf\nHost pelican\n");
      rerender(explorer(1));

      await waitFor(() => expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\nHost pelican\n"));
      expect(configApi.overview).toHaveBeenCalledTimes(2);
    });

    it("keeps what was typed in the open file", async () => {
      const user = userEvent.setup();
      const { rerender } = render(explorer(0));
      const text = await screen.findByLabelText(/File text.*config/);
      await user.type(text, "Host mirage");
      const typed = (text as HTMLTextAreaElement).value;

      undoRestores("Include conf.d/*.conf\nHost pelican\n");
      rerender(explorer(1));

      await waitFor(() => expect(configApi.overview).toHaveBeenCalledTimes(2));
      expect(screen.getByLabelText(/File text.*config/)).toHaveValue(typed);
    });

    // changedOnDisk は、読んだあとにファイルが変わったときの、sshc エンジンの断り。
    const changedOnDisk = new ApiError("config_conflict", 409, {
      code: "config_conflict",
      message: "changed on disk",
      conflict: {
        path: "config",
        externalChange: [{ op: "insert", text: "Host pelican", newLine: 2 }],
        localChange: [{ op: "insert", text: "Host mirage", newLine: 2 }],
      },
    });

    it("編集を取り消し後の中身に当て直すので、保存しても戻った接続先が残る", async () => {
      const user = userEvent.setup();
      vi.mocked(configApi.file).mockResolvedValue({
        file: { path: "config", absolute: "/home/tester/.ssh/config" }, contents: "Host r100\n\nHost dunlin\n", digest: "digest", editable: true, exists: true,
      });
      vi.mocked(configApi.save).mockResolvedValue({ transactionId: "t-save", written: ["config"], preview: { operation: "config.file_raw", diffs: [] } });
      const { rerender } = render(explorer(0));
      await user.type(await screen.findByLabelText(/File text.*config/), "\tPort 2222");

      undoRestores("Host pelican\n\nHost r100\n\nHost dunlin\n");
      rerender(explorer(1));
      const merged = "Host pelican\n\nHost r100\n\nHost dunlin\n\tPort 2222";
      await waitFor(() => expect(screen.getByLabelText(/File text.*config/)).toHaveValue(merged));
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({
        kind: "file_raw", path: "config", base: "Host pelican\n\nHost r100\n\nHost dunlin\n", raw: merged,
      }));
    });

    it("編集中の行と重なるときは、取り消しで変わったことと2つの違いを出し、破棄すると読み直す", async () => {
      const user = userEvent.setup();
      vi.mocked(configApi.preview).mockRejectedValue(changedOnDisk);
      const { rerender } = render(explorer(0));
      await user.type(await screen.findByLabelText(/File text.*config/), "Host mirage");

      undoRestores("Include conf.d/*.conf\nHost pelican\n");
      rerender(explorer(1));

      expect(await screen.findByRole("alert")).toHaveTextContent("Undoing the deletion restored lines that overlap your edit.");
      expect(screen.getByText("+ Host pelican")).toBeInTheDocument();
      expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\nHost mirage");

      await user.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\nHost pelican\n"));
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("保存がファイルの変更で断られたあとに破棄すると、変わったあとの中身を読み直す", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    await user.type(await screen.findByLabelText(/File text.*config/), "Host mirage");
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("config_conflict", 409, { code: "config_conflict", message: "changed on disk" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    vi.mocked(configApi.file).mockResolvedValue({
      file: { path: "config", absolute: "/home/tester/.ssh/config" }, contents: "Host dunlin\n", digest: "changed", editable: true, exists: true,
    });

    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    await waitFor(() => expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Host dunlin\n"));
  });

  it("says a deleted file can be restored from History when the time to undo is off", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t-delete", written: ["conf.d/10-home.conf"], preview: { operation: "config.file_delete", diffs: [] },
    });
    render(<WithDeletionUndo><ConfigExplorer /></WithDeletionUndo>);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await screen.findByLabelText(/File text/);
    await chooseFileAction(user, "conf.d/10-home.conf", "Delete file");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete it" }));

    expect(await screen.findByText("Deleted conf.d/10-home.conf. It can be restored from History.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("shows a refused delete once, inside the confirmation, and keeps the confirmation open", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockRejectedValue(
      new ApiError("config_conflict", 409, { code: "config_conflict", message: "changed on disk" }),
    );

    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    await screen.findByLabelText(/File text/);
    await chooseFileAction(user, "conf.d/10-home.conf", "Delete file");
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete it" }));

    const failure = await within(dialog).findByRole("alert");
    expect(failure).toHaveTextContent("The file changed outside this application. Nothing was written.");
    expect(screen.getAllByRole("alert")).toEqual([failure]);
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("keeps renaming and deleting the file out of reach while the draft is unsaved, but not the directory actions", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    await user.type(await screen.findByLabelText(/File text.*config/), "Host lab");

    await user.click(screen.getByRole("button", { name: "Actions for config" }));

    expect(screen.getByRole("menuitem", { name: "Rename file" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Rename file" })).toHaveAttribute("title", expect.stringContaining("unsaved edits"));
    expect(screen.getByRole("menuitem", { name: "Delete file" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Create directory" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Delete directory" })).toBeEnabled();
  });

  it("keeps an edit begun after the rename field opened, and says to save it first instead of renaming", async () => {
    const user = userEvent.setup();
    render(<ToastProvider><ConfigExplorer /></ToastProvider>);
    await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
    const editor = await screen.findByLabelText(/File text.*10-home/);
    await chooseFileAction(user, "conf.d/10-home.conf", "Rename file");

    await user.type(editor, "  Port 2222");
    await user.type(screen.getByLabelText("New path"), "conf.d/11-home.conf");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Save them or reopen the file first");
    expect(configApi.save).not.toHaveBeenCalled();
    expect(editor).toHaveValue("Host nas\n\tUser aida\n  Port 2222");
  });

  it("deletes an empty directory typed after choosing Delete directory, and closes the field", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockResolvedValue({
      transactionId: "t1", written: ["conf.d/eu"], preview: { operation: "config.directory_delete", diffs: [] },
    });
    render(<ConfigExplorer />);

    await chooseFileAction(user, "config", "Delete directory");
    await user.type(screen.getByLabelText("Directory path"), "conf.d/eu");
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(configApi.save).toHaveBeenCalledWith({ kind: "directory_delete", path: "conf.d/eu" }));
    expect(screen.queryByLabelText("Directory path")).not.toBeInTheDocument();
  });

  it("puts the button that creates the file at the right end, after Cancel", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    await user.click(await screen.findByRole("button", { name: "Create file" }));

    const form = screen.getByLabelText("New file path").closest("form")!;
    expect(within(form).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Create"]);
  });

  it("closes the path field on Cancel without sending anything", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "Create file" }));
    await user.type(screen.getByLabelText("New file path"), "conf.d/30-lab.conf");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("New file path")).not.toBeInTheDocument();
    expect(configApi.save).not.toHaveBeenCalled();
  });

  it("opens the file the address names and selects the targeted line", async () => {
    window.history.replaceState(null, "", "/config?file=conf.d%2F10-home.conf");
    render(<ConfigExplorer target={{ path: "conf.d/10-home.conf", line: 2, request: 1 }} />);

    const editor = await screen.findByLabelText<HTMLTextAreaElement>(/File text/);

    expect(configApi.file).toHaveBeenCalledWith("conf.d/10-home.conf");
    await waitFor(() => expect(editor.selectionStart).toBe("Host nas\n".length));
    expect(editor.selectionEnd).toBe("Host nas\n\tUser aida".length);
    expect(editor).toHaveFocus();
    expect(screen.getByText(/conf\.d\/10-home\.conf.*line 2/)).toBeInTheDocument();
  });

  it("clears the handed target at once and still selects its line instead of opening the entry file", async () => {
    window.history.replaceState(null, "", "/config?file=conf.d%2F10-home.conf");
    const onTargetHandled = vi.fn();
    const { rerender } = render(
      <ConfigExplorer target={{ path: "conf.d/10-home.conf", line: 2, request: 4 }} onTargetHandled={onTargetHandled} />,
    );
    expect(onTargetHandled).toHaveBeenCalledWith(4);
    rerender(<ConfigExplorer target={null} onTargetHandled={onTargetHandled} />);

    const editor = await screen.findByLabelText<HTMLTextAreaElement>(/File text.*conf\.d/);
    await waitFor(() => expect(editor.selectionStart).toBe("Host nas\n".length));
    expect(configApi.file).not.toHaveBeenCalledWith("config");
    expect(onTargetHandled).toHaveBeenCalledTimes(1);
  });

  it("creates a new configuration file inside ~/.ssh", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.createFile).mockResolvedValue({
      transactionId: "t2", written: ["conf.d/30-lab.conf"], preview: { operation: "config.file_raw", diffs: [] },
    });

    render(<ConfigExplorer />);

    await user.click(await screen.findByRole("button", { name: "Create file" }));
    await user.type(screen.getByLabelText("New file path"), "conf.d/30-lab.conf");
    await user.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(configApi.createFile).toHaveBeenCalledWith("conf.d/30-lab.conf", "# created by sshc\n"));
  });

  it("どこからもIncludeされていないファイルを作ると、ほかのファイルを開いたあとも一覧から開き直せる", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.createFile).mockImplementation(async (path) => {
      vi.mocked(configApi.unincludedFiles).mockResolvedValue([path]);
      return { transactionId: "t2", written: [path], preview: { operation: "config.file_raw", diffs: [] } };
    });
    render(<ConfigExplorer />);
    await user.click(await screen.findByRole("button", { name: "Create file" }));
    await user.type(screen.getByLabelText("New file path"), "drafts/30-lab.conf");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByLabelText(/File text.*drafts\/30-lab\.conf/);

    await user.click(screen.getByRole("button", { name: "config" }));
    await screen.findByLabelText(/File text — config/);
    await user.click(screen.getByRole("button", { name: "drafts/30-lab.conf" }));

    expect(await screen.findByLabelText(/File text.*drafts\/30-lab\.conf/)).toBeInTheDocument();
  });

  it.each([
    ["the engine finds something at the path", { code: "destination_exists", message: "request rejected" }],
    ["a file appears at the path while it is being created", {
      code: "config_conflict", message: "request rejected",
      conflict: { path: "conf.d/10-home.conf", externalChange: [{ op: "insert", text: "Host nas" }], localChange: [] },
    }],
  ])("says under the path field that the name is taken when %s, and keeps the path", async (_, problem) => {
    const user = userEvent.setup();
    vi.mocked(configApi.createFile).mockRejectedValue(new ApiError(problem.code, 409, problem));
    render(<ConfigExplorer />);
    await user.click(await screen.findByRole("button", { name: "Create file" }));
    await user.type(screen.getByLabelText("New file path"), "conf.d/10-home.conf");

    await user.click(screen.getByRole("button", { name: "Create" }));

    const field = screen.getByLabelText("New file path");
    await waitFor(() => expect(field).toHaveAccessibleDescription(/A file or directory with that name already exists/));
    expect(field).toHaveValue("conf.d/10-home.conf");
    expect(screen.queryByText(/changed outside/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Host nas/)).not.toBeInTheDocument();
  });

  it("says under the path field why the new path cannot be used when renaming a file", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.save).mockRejectedValue(new ApiError("invalid_request", 400, {
      code: "invalid_request", message: "request rejected", reason: "path_too_long",
    }));
    render(<ConfigExplorer />);
    await chooseFileAction(user, "config", "Rename file");
    await user.type(screen.getByLabelText("New path"), "a-very-long-name.conf");

    await user.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(screen.getByLabelText("New path")).toHaveAccessibleDescription(/The name or path is too long/));
  });

  it("asks before another file replaces an unsaved draft, and keeps the draft when editing continues", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    const editor = await screen.findByLabelText(/File text.*config/);
    await user.type(editor, "Host lab");

    await user.click(screen.getByRole("button", { name: "conf.d/10-home.conf" }));
    expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));

    expect(configApi.file).not.toHaveBeenCalledWith("conf.d/10-home.conf");
    expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\nHost lab");

    await user.click(screen.getByRole("button", { name: "conf.d/10-home.conf" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(await screen.findByLabelText(/File text.*conf\.d/)).toHaveValue("Host nas\n\tUser aida\n");
  });

  it("asks before going back to another file replaces an unsaved draft, and goes there once discarded", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    await screen.findByLabelText(/File text.*config/);
    await user.click(screen.getByRole("button", { name: "conf.d/10-home.conf" }));
    await user.type(await screen.findByLabelText(/File text.*conf\.d/), "Host lab");
    const entries = window.history.length;

    window.history.back();
    expect(await screen.findByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
    expect(screen.getByLabelText(/File text.*conf\.d/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(await screen.findByLabelText(/File text — config\./)).toHaveValue("Include conf.d/*.conf\n");
    expect(window.location.search).toBe("");
    expect(window.history.length).toBe(entries);
  });

  it("shows the file list instead of an empty file when the address names a file that is gone", async () => {
    vi.mocked(configApi.file).mockImplementation(async (path) => ({
      file: { path, absolute: `/home/tester/.ssh/${path}` },
      contents: path === "config" ? "Include conf.d/*.conf\n" : "",
      digest: "digest",
      editable: true,
      exists: path === "config",
    }));
    window.history.replaceState(null, "", "/config?file=conf.d%2Fdeleted.conf");
    render(<ConfigExplorer />);

    expect(await screen.findByLabelText(/File text — config\./)).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("keeps the draft instead of reading the file again when the open file is chosen again", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    const editor = await screen.findByLabelText(/File text.*config/);
    await user.type(editor, "Host lab");

    await user.click(screen.getByRole("button", { name: "config" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(configApi.file).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\nHost lab");
  });

  it("asks before creating a file, because the new file replaces the unsaved draft", async () => {
    const user = userEvent.setup();
    render(<ConfigExplorer />);
    await user.type(await screen.findByLabelText(/File text.*config/), "Host lab");
    await user.click(screen.getByRole("button", { name: "Create file" }));
    await user.type(screen.getByLabelText("New file path"), "conf.d/30-lab.conf");

    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
    expect(configApi.save).not.toHaveBeenCalled();
  });

  it("stops leaving Config with an unsaved draft, but keeps it while the same file stays open", async () => {
    const user = userEvent.setup();
    const navigation = captureNavigationBlocker();
    const onNavigateLocation = vi.fn();
    render(
      <ConfigExplorerPage
        location={{ pathname: "/config", search: "" }}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
      />,
    );
    await user.type(await screen.findByLabelText(/File text.*config/), "Host lab");

    expect(navigation.tryNavigate("/config")).toBe(true);
    expect(navigation.tryNavigate("/config", "?file=config")).toBe(true);
    expect(navigation.tryNavigate("/config", "?create=file")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(navigation.tryNavigate("/keys")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(onNavigateLocation).toHaveBeenCalledWith("/keys");
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })));
    });

    it("shows the file chosen from the list in its place, and goes back to the list keeping the draft", async () => {
      const user = userEvent.setup();
      render(<ConfigExplorer />);
      expect(await screen.findByRole("button", { name: "Create file" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "config" }));
      expect(screen.queryByRole("button", { name: "Create file" })).toBeNull();
      await user.type(screen.getByLabelText(/File text.*config/), "Host lab");

      await user.click(screen.getByRole("button", { name: "All files" }));
      expect(await screen.findByRole("button", { name: "Create file" })).toBeInTheDocument();
      expect(screen.getByLabelText(/File text.*config/)).toHaveValue("Include conf.d/*.conf\nHost lab");
      expect(configApi.file).toHaveBeenCalledTimes(1);
    });

    it("shows the list again when the browser goes back from an opened file or from the new file's form", async () => {
      const user = userEvent.setup();
      render(<ConfigExplorer />);

      await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
      expect(window.location.search).toBe("?file=conf.d%2F10-home.conf");
      window.history.back();
      await user.click(await screen.findByRole("button", { name: "Create file" }));
      expect(screen.getByLabelText("New file path")).toBeInTheDocument();
      window.history.back();

      expect(await screen.findByRole("button", { name: "Create file" })).toBeInTheDocument();
      expect(screen.queryByLabelText("New file path")).toBeNull();
      expect(window.location.search).toBe("");
    });

    it("shows the list after the opened file is deleted", async () => {
      const user = userEvent.setup();
      vi.mocked(configApi.save).mockResolvedValue({
        transactionId: "t9", written: [], preview: { operation: "config.file_delete", diffs: [] },
      });
      render(<ConfigExplorer />);

      await user.click(await screen.findByRole("button", { name: "conf.d/10-home.conf" }));
      await chooseFileAction(user, "conf.d/10-home.conf", "Delete file");
      await user.click(screen.getByRole("button", { name: "Delete it" }));

      expect(await screen.findByRole("button", { name: "Create file" })).toBeInTheDocument();
      expect(window.location.search).toBe("");
    });
  });
});
