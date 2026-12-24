import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({ snippetsApi: { library: vi.fn() } }));

// A phone shows the list or the opened snippet, one at a time, as Connections does.
beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: true,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
});

it("opens a snippet from the list on a phone and goes back to the list", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [
      { id: "one", name: "Check disk", command: "df -h", variables: [] },
      { id: "two", name: "Check memory", command: "free -h", variables: [] },
    ], startup: [],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);

  await user.click(await screen.findByRole("button", { name: /Check memory/ }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Check memory");
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("free -h");
  // The heading row with Add snippet makes way for the opened snippet.
  expect(screen.queryByRole("button", { name: "Add snippet" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "All snippets" }));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());

  await user.click(screen.getByRole("button", { name: "Add snippet" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("");
});

it("offers to add the first snippet when none is saved", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [], startup: [] });
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);

  expect(await screen.findByText("No snippets yet")).toBeInTheDocument();
  await user.click(screen.getAllByRole("button", { name: "Add snippet" })[0]!);
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
});

it("goes back to the list from the snippet the address names, and leaves no way back to it", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [{ id: "two", name: "Check memory", command: "free -h", variables: [] }], startup: [],
  } as never);
  window.history.replaceState(null, "", "/snippets?snippet=two");
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("Check memory");
  const entries = window.history.length;

  await user.click(screen.getByRole("button", { name: "All snippets" }));

  expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
  expect(window.location.search).toBe("");
  expect(window.history.length).toBe(entries);
});

it("shows the list again when the browser goes back from an opened snippet", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [{ id: "two", name: "Check memory", command: "free -h", variables: [] }], startup: [],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);

  await user.click(await screen.findByRole("button", { name: /Check memory/ }));
  expect(window.location.search).toBe("?snippet=two");
  window.history.back();

  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument());
  expect(window.location.pathname).toBe("/snippets");
});

it("shows the list when the address names a snippet that is gone", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [{ id: "two", name: "Check memory", command: "free -h", variables: [] }], startup: [],
  } as never);
  window.history.replaceState(null, "", "/snippets?snippet=deleted");
  render(<SnippetsPanel aliases={["test-host"]} />);

  expect(await screen.findByRole("button", { name: /Check memory/ })).toBeInTheDocument();
  // アドレスは、一覧を描いたあとの effect で直る。
  await waitFor(() => expect(window.location.search).toBe(""));
});
