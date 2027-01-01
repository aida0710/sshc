import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "../ui/ToastProvider";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi, type Preview, type Snippet } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({ snippetsApi: { library: vi.fn(), create: vi.fn(), preview: vi.fn() } }));

const savedAt = { createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" };
const checkDisk: Snippet = { id: "one", name: "Check disk", description: "", command: "df -h", variables: [], ...savedAt };
const restartWeb: Snippet = { id: "two", name: "Restart web", description: "", command: "systemctl restart web", variables: [], ...savedAt };

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset();
  vi.mocked(snippetsApi.create).mockReset();
  vi.mocked(snippetsApi.preview).mockReset();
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
