import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({
  snippetsApi: { library: vi.fn(), setStartup: vi.fn() },
}));

const library = {
  snippets: [{ id: "alpha", name: "Alpha", command: "uptime", variables: [] }],
  startup: [],
} as never;

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset().mockResolvedValue(library);
  vi.mocked(snippetsApi.setStartup).mockReset().mockResolvedValue(undefined);
});

async function chooseAlpha(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
}

async function openCheckDisk(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
}

it("sets the startup snippet on the first host when the host list arrives after the panel", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<SnippetsPanel aliases={[]} />);
  await chooseAlpha(user);

  rerender(<SnippetsPanel aliases={["web", "db"]} />);
  await user.click(screen.getByRole("button", { name: "Set startup snippet" }));

  expect(snippetsApi.setStartup).toHaveBeenCalledWith("web", "alpha", {});
});

it("falls back to the first host when the chosen host disappears from the list", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<SnippetsPanel aliases={["web", "db"]} />);
  await chooseAlpha(user);
  await user.selectOptions(screen.getByRole("combobox", { name: "Host for the startup snippet" }), "db");

  rerender(<SnippetsPanel aliases={["web"]} />);
  await user.click(screen.getByRole("button", { name: "Set startup snippet" }));

  expect(snippetsApi.setStartup).toHaveBeenCalledWith("web", "alpha", {});
});

const snippets = [
  { id: "one", name: "Check disk", command: "df -h", variables: [] },
];

it("shows a startup assignment as stopped once its destination changed", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets,
    startup: [{ alias: "test-host", snippetId: "one", stale: true }],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await openCheckDisk(user);
  expect(
    await screen.findByText(
      /The destination, the authentication settings, or the VPN profile changed after this snippet was assigned/,
    ),
  ).toBeInTheDocument();
});

it("does not warn about a startup assignment whose destination is unchanged", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets,
    startup: [{ alias: "test-host", snippetId: "one", stale: false }],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await openCheckDisk(user);
  expect(screen.getByRole("combobox", { name: "Host for the startup snippet" })).toHaveValue("test-host");
  expect(screen.queryByText(/changed after this snippet was assigned/)).not.toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Hosts with a stopped assignment" }))
    .not.toBeInTheDocument();
});

// 停止中の割り当ては、ドロップダウンでそのホストを選ばなくても、どのホストのものか分かる。
// 更新で古い形式の割り当てがまとめて停止中になっても、割り当て直す先を探せる。
it("lists every host whose startup assignment stopped, whichever host is selected", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets,
    startup: [
      { alias: "web", snippetId: "one", stale: true },
      { alias: "db", snippetId: "one", stale: false },
      { alias: "batch", snippetId: "one", stale: true },
    ],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["db", "web", "batch"]} />);
  await openCheckDisk(user);

  const stopped = await screen.findByRole("list", { name: "Hosts with a stopped assignment" });
  expect(within(stopped).getAllByRole("listitem").map((item) => item.textContent))
    .toEqual(["web", "batch"]);
  expect(screen.getByText(/Stopped assignments: 2\./))
    .toBeInTheDocument();
  expect(screen.queryByText(/changed after this snippet was assigned/)).not.toBeInTheDocument();

  await user.selectOptions(screen.getByRole("combobox", { name: "Host for the startup snippet" }), "batch");
  expect(screen.getByText(/changed after this snippet was assigned/)).toBeInTheDocument();
});

function startupSection() {
  return screen.getByRole("region", { name: "Connection startup" });
}

const twoSnippets = [...snippets, { id: "two", name: "Restart web", command: "systemctl restart web", variables: [] }];

it("ほかのスニペットを割り当ててある接続先では、置き換えになることを先に見せ、解除のボタンを出さない", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: twoSnippets,
    startup: [{ alias: "r100", snippetId: "two", stale: false }],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100", "mirage"]} />);
  await openCheckDisk(user);

  expect(screen.getByText(/^Restart web is assigned to this host\./)).toBeInTheDocument();
  expect(within(startupSection()).queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Replace with this snippet" }));
  expect(snippetsApi.setStartup).toHaveBeenCalledWith("r100", "one", {});
});

it("割り当てを断られると、自動実行の節に理由を出す", async () => {
  vi.mocked(snippetsApi.setStartup).mockRejectedValue(new ApiError("startup_snippet_limit", 409, null));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await chooseAlpha(user);

  await user.click(screen.getByRole("button", { name: "Set startup snippet" }));

  expect(await within(startupSection()).findByRole("alert")).toHaveTextContent(/startup snippet/);
});

it("接続先の一覧にない割り当ては、選ばせる案内に数えず、接続名ごとに解除できる", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets,
    startup: [{ alias: "r100", snippetId: "one", stale: false }, { alias: "pelican", snippetId: "one", stale: true }],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100", "mirage"]} />);
  await openCheckDisk(user);

  expect(screen.queryByText(/Stopped assignments/)).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole("combobox", { name: "Host for the startup snippet" }), "mirage");
  await user.click(screen.getByRole("button", { name: "Clear the startup snippet of pelican" }));

  expect(snippetsApi.setStartup).toHaveBeenCalledWith("pelican", "", {});
  expect(screen.getByRole("combobox", { name: "Host for the startup snippet" })).toHaveValue("mirage");
});

it("接続先の一覧を読み終えるまでは、割り当てを一覧にない接続先のものとして出さない", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets, startup: [{ alias: "r100", snippetId: "one", stale: false }],
  } as never);
  const user = userEvent.setup();
  const { rerender } = render(<SnippetsPanel aliases={[]} aliasesRead={false} />);
  await openCheckDisk(user);
  expect(screen.queryByText("Hosts not in the list")).not.toBeInTheDocument();

  rerender(<SnippetsPanel aliases={["mirage"]} aliasesRead />);
  expect(screen.getByText("Hosts not in the list")).toBeInTheDocument();
});

it("割り当ててある接続先を一覧に出し、その接続先を選んだ状態で開く", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: twoSnippets,
    startup: [{ alias: "mirage", snippetId: "one", stale: false }, { alias: "r100", snippetId: "two", stale: false }],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100", "mirage"]} />);
  await openCheckDisk(user);

  const assigned = screen.getByRole("list", { name: "Hosts that run this snippet on connection" });
  expect(within(assigned).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["mirage"]);
  expect(screen.getByRole("combobox", { name: "Host for the startup snippet" })).toHaveValue("mirage");
});

it("解除すると一覧から消え、同じ接続先を選んだままになる", async () => {
  vi.mocked(snippetsApi.library)
    .mockResolvedValueOnce({ snippets: twoSnippets, startup: [{ alias: "mirage", snippetId: "one", stale: false }] } as never)
    .mockResolvedValue({ snippets: twoSnippets, startup: [] } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100", "mirage"]} />);
  await openCheckDisk(user);

  await user.click(within(startupSection()).getByRole("button", { name: "Clear" }));

  expect(snippetsApi.setStartup).toHaveBeenCalledWith("mirage", "", {});
  expect(await screen.findByRole("button", { name: "Set startup snippet" })).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Hosts that run this snippet on connection" })).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Host for the startup snippet" })).toHaveValue("mirage");
});
