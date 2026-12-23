import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({ snippetsApi: { library: vi.fn(), create: vi.fn() } }));

const library = {
  snippets: [{ id: "one", name: "Check disk", command: "df -h", variables: [] }],
  startup: [],
} as never;

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset();
  vi.mocked(snippetsApi.create).mockReset();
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
  await user.type(screen.getByRole("textbox", { name: "Command" }), "echo {{");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("The snippet or its variables have values that cannot be used.")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Broken");
  expect(screen.queryByText("invalid_snippet")).not.toBeInTheDocument();
});
