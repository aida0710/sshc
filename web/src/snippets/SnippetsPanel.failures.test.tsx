import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({ snippetsApi: { library: vi.fn(), create: vi.fn(), preview: vi.fn() } }));

const library = {
  snippets: [{ id: "one", name: "Check disk", command: "df -h", variables: [] }],
  startup: [],
} as never;

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset();
  vi.mocked(snippetsApi.create).mockReset();
  vi.mocked(snippetsApi.preview).mockReset();
});

it("says the library could not be read instead of calling it empty, and reads it again on request", async () => {
  vi.mocked(snippetsApi.library)
    .mockRejectedValueOnce(new ApiError("snippet_failed", 500, null))
    .mockResolvedValue(library);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);

  expect(await screen.findByText("Snippets could not be read.")).toBeInTheDocument();
  expect(screen.queryByText("No snippets yet")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: /Check disk/ })).toBeInTheDocument();
  expect(screen.queryByText("Snippets could not be read.")).not.toBeInTheDocument();
});

it("explains a refused save in words instead of showing the failure code", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(library);
  vi.mocked(snippetsApi.create).mockRejectedValue(new ApiError("invalid_snippet", 400, null));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await screen.findByRole("button", { name: /Check disk/ });
  await user.click(screen.getAllByRole("button", { name: "Add snippet" })[0]!);

  await user.type(screen.getByRole("textbox", { name: "Name" }), "Broken");
  await user.type(screen.getByRole("textbox", { name: "Command" }), "echo");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("The snippet or its variables have values that cannot be used.")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Broken");
  expect(screen.queryByText("invalid_snippet")).not.toBeInTheDocument();
});

it("自動実行の割り当てに合わない変更の保存を断られると、どの接続先のどの変数かを出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(library);
  vi.mocked(snippetsApi.create).mockRejectedValue(new ApiError("invalid_snippet", 400, {
    code: "invalid_snippet", message: "request rejected", reason: "variable_missing", field: "inputs.path", detail: "mirage",
  }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["mirage"]} />);
  await user.click((await screen.findAllByRole("button", { name: "Add snippet" }))[0]!);
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Disk of a folder");
  await user.type(screen.getByRole("textbox", { name: "Command" }), "du -sh {{{{path}}");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText(/startup snippet of mirage do not fit the variable path/)).toBeVisible();
});

it("スニペットの数の上限で保存を断られると、上限に達したことを出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(library);
  vi.mocked(snippetsApi.create).mockRejectedValue(new ApiError("snippet_limit", 409, null));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["mirage"]} />);
  await user.click((await screen.findAllByRole("button", { name: "Add snippet" }))[0]!);
  await user.type(screen.getByRole("textbox", { name: "Name" }), "One more");
  await user.type(screen.getByRole("textbox", { name: "Command" }), "uptime");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText(/No more snippets can be saved/)).toBeVisible();
});

it("選んだ接続先の1つを解決できずに確認を断られると、どの接続先かを出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(library);
  vi.mocked(snippetsApi.preview).mockRejectedValue(new ApiError("alias_unresolvable", 409, {
    code: "alias_unresolvable", message: "request rejected", detail: "pelican",
  }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100", "pelican"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("checkbox", { name: "pelican" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(await screen.findByText(/^The settings for pelican could not be resolved\./)).toBeVisible();
});
