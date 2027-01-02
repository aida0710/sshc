import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "../ui/ToastProvider";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi, type Job, type Preview, type Snippet } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({
  snippetsApi: { library: vi.fn(), create: vi.fn(), update: vi.fn(), preview: vi.fn(), start: vi.fn(), job: vi.fn() },
}));

const savedAt = { createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" };
const checkDisk: Snippet = { id: "one", name: "Check disk", description: "", command: "df -h", variables: [], ...savedAt };
const restartWeb: Snippet = { id: "two", name: "Restart web", description: "", command: "systemctl restart web", variables: [], ...savedAt };

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset();
  vi.mocked(snippetsApi.create).mockReset();
  vi.mocked(snippetsApi.update).mockReset();
  vi.mocked(snippetsApi.preview).mockReset();
  vi.mocked(snippetsApi.start).mockReset();
  vi.mocked(snippetsApi.job).mockReset().mockImplementation(() => new Promise<Job>(() => undefined));
});

it("says the library is loading instead of showing an empty list", async () => {
  let answer: () => void = () => undefined;
  vi.mocked(snippetsApi.library).mockImplementation(() => new Promise((resolve) => {
    answer = () => resolve({ snippets: [checkDisk], startup: [] });
  }));
  render(<SnippetsPanel aliases={["test-host"]} />);

  expect(screen.getByRole("status")).toHaveTextContent("Loading snippets");
  await act(async () => answer());
  expect(await screen.findByRole("button", { name: /Check disk/ })).toBeInTheDocument();
  expect(screen.queryByText("Loading snippets…")).not.toBeInTheDocument();
});

it("shows the save working, then says the changes were saved and puts the bar away", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  let answer: () => void = () => undefined;
  vi.mocked(snippetsApi.create).mockImplementation(() => new Promise((resolve) => {
    answer = () => {
      vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk, restartWeb], startup: [] });
      resolve(restartWeb);
    };
  }));
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["test-host"]} /></ToastProvider>);
  await screen.findByRole("button", { name: /Check disk/ });
  await user.click(screen.getAllByRole("button", { name: "Add snippet" })[0]!);

  await user.type(screen.getByRole("textbox", { name: "Name" }), restartWeb.name);
  await user.type(screen.getByRole("textbox", { name: "Command" }), restartWeb.command);
  const save = screen.getByRole("button", { name: "Save" });
  await user.click(save);

  expect(save).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByText("Saved your changes.")).not.toBeInTheDocument();
  await act(async () => answer());
  expect(await screen.findByText("Saved your changes.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
});

it("offers to save only while there are changes, and puts them back when they are discarded", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  const name = screen.getByRole("textbox", { name: "Name" });
  expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

  await user.type(name, "!");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  await user.clear(name);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(name).toHaveValue(checkDisk.name);
  expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
});

it("スニペット名の前後の空白は、取り除いて保存する", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  vi.mocked(snippetsApi.create).mockResolvedValue(restartWeb);
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["test-host"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: "Add snippet" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), `  ${restartWeb.name} `);
  await user.type(screen.getByRole("textbox", { name: "Command" }), restartWeb.command);
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(snippetsApi.create).toHaveBeenCalledWith(expect.objectContaining({ name: restartWeb.name }));
});

// 上限の96はバイトの数で、日本語は1文字が3バイトである。
it("日本語で33文字のスニペット名は、保存を止めて、日本語で入力できる文字数を欄の下に出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  const name = screen.getByRole("textbox", { name: "Name" });

  fireEvent.change(name, { target: { value: "踏".repeat(33) } });
  expect(name).toHaveAccessibleDescription(/up to 96 characters, or 32 in Japanese/);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

  fireEvent.change(name, { target: { value: ` ${"踏".repeat(32)} ` } });
  expect(name).toHaveAccessibleDescription("");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("双方向制御文字のあるスニペット名は、保存を止めて、理由を欄の下に出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  const name = screen.getByRole("textbox", { name: "Name" });

  fireEvent.change(name, { target: { value: "ops\u202edunlin" } });

  expect(name).toHaveAccessibleDescription(/bidirectional control characters/);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("保存済みの名前に双方向制御文字があっても、名前を変えなければ、ほかの欄の変更を保存できる", async () => {
  const saved: Snippet = { ...checkDisk, name: "ops\u202edunlin" };
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [saved], startup: [] });
  const answer = holdUpdate({ ...saved, description: "Root volume" });
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["r100"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: /dunlin/ }));
  const name = screen.getByRole("textbox", { name: "Name" });

  await user.type(screen.getByRole("textbox", { name: "Description" }), "Root volume");
  expect(name).toHaveAccessibleDescription("");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await act(async () => answer());

  expect(await screen.findByText("Saved your changes.")).toBeInTheDocument();
  expect(snippetsApi.update).toHaveBeenCalledWith("one", expect.objectContaining({ name: saved.name, description: "Root volume" }));
});

it("保存できない説明とコマンドは、保存を止めて、それぞれの欄の下に理由を出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  const description = screen.getByRole("textbox", { name: "Description" });

  fireEvent.change(description, { target: { value: "踏".repeat(683) } });
  expect(description).toHaveAccessibleDescription(/description is too long/);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(description, { target: { value: "" } });

  fireEvent.change(screen.getByRole("textbox", { name: "Command" }), { target: { value: "docker ps --format '{{.Names}}'" } });
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveAccessibleDescription(/can only mark a variable/);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("まだ入力していない欄があるあいだ、保存の帯に、先に入力する欄を出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: "Add snippet" }));

  await user.type(screen.getByRole("textbox", { name: "Command" }), "uptime");
  expect(screen.getByText("Enter a name to save")).toBeInTheDocument();
  await user.clear(screen.getByRole("textbox", { name: "Command" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Uptime");
  expect(screen.getByText("Enter a command to save")).toBeInTheDocument();
});

it("does not call a finished preview a save", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  vi.mocked(snippetsApi.preview).mockResolvedValue({ targets: [] } as unknown as Preview);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);

  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  await user.click(screen.getByRole("checkbox", { name: "test-host" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(await screen.findByText("Review exact commands")).toBeInTheDocument();
  expect(screen.queryByText("Saved your changes.")).not.toBeInTheDocument();
});

it("leaves the person where they went while a new snippet was being saved", async () => {
  let answer: () => void = () => undefined;
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  vi.mocked(snippetsApi.create).mockImplementation(() => new Promise((resolve) => {
    answer = () => resolve(restartWeb);
  }));
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["test-host"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: "Add snippet" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), restartWeb.name);
  await user.type(screen.getByRole("textbox", { name: "Command" }), restartWeb.command);
  await user.click(screen.getByRole("button", { name: "Save" }));

  await user.click(screen.getByRole("button", { name: /Check disk/ }));
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await act(async () => answer());

  expect(await screen.findByText("Saved your changes.")).toBeInTheDocument();
  expect(window.location.search).toBe("?snippet=one");
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue(checkDisk.name);
});

const tailLog: Snippet = {
  id: "tail", name: "Tail", description: "", command: "tail {{path}}",
  variables: [{ name: "path", type: "string", required: true }], ...savedAt,
};

// holdUpdate は、保存の応答を止めておく。返す関数で応答する。応答したあとの一覧は、保存したものに替わる。
function holdUpdate(saved: Snippet): () => void {
  let answer: () => void = () => undefined;
  vi.mocked(snippetsApi.update).mockImplementation(() => new Promise<Snippet>((resolve) => {
    answer = () => {
      vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [saved], startup: [] });
      resolve(saved);
    };
  }));
  return () => answer();
}

it("保存しても、入力した変数の値、実行中のジョブ、自動実行に選んだ接続先を残す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [tailLog], startup: [] });
  vi.mocked(snippetsApi.preview).mockResolvedValue({ targets: [] } as unknown as Preview);
  vi.mocked(snippetsApi.start).mockResolvedValue({
    id: "job", status: "running", startedAt: savedAt.createdAt,
    results: [{ targetId: "r100", alias: "r100", status: "running", stdout: "first output" }],
  });
  const answer = holdUpdate({ ...tailLog, description: "App log" });
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["r100", "pelican"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  await user.type(screen.getByRole("textbox", { name: "path · Value" }), "app.log");
  await user.selectOptions(screen.getByRole("combobox", { name: "Host for the startup snippet" }), "pelican");
  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));
  await user.click(await screen.findByRole("button", { name: "Run on these hosts" }));
  expect(await screen.findByText("first output")).toBeInTheDocument();

  await user.type(screen.getByRole("textbox", { name: "Description" }), "App log");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await act(async () => answer());

  expect(await screen.findByText("Saved your changes.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "path · Value" })).toHaveValue("app.log");
  expect(screen.getByText("first output")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Host for the startup snippet" })).toHaveValue("pelican");
});

it("保存の応答を待つあいだに入力した変更は、保存のあとも未保存の変更として残す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  const answer = holdUpdate({ ...checkDisk, description: "Root" });
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["r100"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  const description = screen.getByRole("textbox", { name: "Description" });
  await user.type(description, "Root");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await user.type(description, " volume");
  await act(async () => answer());

  expect(await screen.findByText("Saved your changes.")).toBeInTheDocument();
  expect(description).toHaveValue("Root volume");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("新しいスニペットの保存を待つあいだに入力した変更は残り、ほかを開く前に破棄を確かめる", async () => {
  let answer: () => void = () => undefined;
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk], startup: [] });
  vi.mocked(snippetsApi.create).mockImplementation(() => new Promise<Snippet>((resolve) => {
    answer = () => {
      vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [checkDisk, restartWeb], startup: [] });
      resolve(restartWeb);
    };
  }));
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["r100"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: "Add snippet" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), restartWeb.name);
  await user.type(screen.getByRole("textbox", { name: "Command" }), restartWeb.command);
  await user.click(screen.getByRole("button", { name: "Save" }));

  await user.type(screen.getByRole("textbox", { name: "Description" }), "After a deploy");
  await act(async () => answer());

  expect(await screen.findByText("Saved your changes.")).toBeInTheDocument();
  expect(window.location.search).toBe("?snippet=two");
  expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("After a deploy");
  await user.click(screen.getByRole("button", { name: /Check disk/ }));
  expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
});

it("コマンドから消して保存した変数の値は、確認に送らない", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [tailLog], startup: [] });
  vi.mocked(snippetsApi.preview).mockResolvedValue({ targets: [] } as unknown as Preview);
  const answer = holdUpdate({ ...tailLog, command: "uptime", variables: [] });
  const user = userEvent.setup();
  render(<ToastProvider><SnippetsPanel aliases={["r100"]} /></ToastProvider>);
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  await user.type(screen.getByRole("textbox", { name: "path · Value" }), "app.log");
  fireEvent.change(screen.getByRole("textbox", { name: "Command" }), { target: { value: "uptime" } });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await act(async () => answer());

  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));
  expect(snippetsApi.preview).toHaveBeenCalledWith("tail", ["r100"], {});
});
