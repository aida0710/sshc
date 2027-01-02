import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { holdDraftsForLock } from "../routing/draftsAcrossLock";
import { lockableRoute } from "../testing/lockableRoute";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);
const LockableSnippetsPanel = lockableRoute(SnippetsPanelPage);

vi.mock("./api", () => ({ snippetsApi: { library: vi.fn() } }));

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [
      { id: "one", name: "Check disk", command: "df -h", variables: [] },
      { id: "two", name: "Check memory", command: "free -h", variables: [] },
    ],
    startup: [],
  } as never);
});

it("asks before another snippet replaces an unsaved edit, and keeps the edit when editing continues", async () => {
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  await user.type(screen.getByRole("textbox", { name: "Command" }), " /var");

  await user.click(screen.getByRole("button", { name: /Check memory/ }));
  expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Keep editing" }));

  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("df -h /var");

  await user.click(screen.getByRole("button", { name: /Check memory/ }));
  await user.click(screen.getByRole("button", { name: "Discard" }));

  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Check memory");
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("free -h");
});

it("asks before a new snippet replaces what was typed for another new one", async () => {
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await screen.findByRole("button", { name: /Check disk/ });
  await user.click(screen.getAllByRole("button", { name: "Add snippet" })[0]!);
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Restart web");

  await user.click(screen.getByRole("button", { name: "Add snippet" }));

  expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Restart web");
});

it("switches snippets without asking while nothing was changed", async () => {
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["test-host"]} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));

  await user.click(screen.getByRole("button", { name: /Check memory/ }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("free -h");
});

it("ロックのあいだに「戻る」を押しても、解除したあとに書きかけのスニペットを開いたままにする", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<LockableSnippetsPanel aliases={["test-host"]} locked={false} />);
  await screen.findByRole("button", { name: /Check disk/ });
  await user.click(screen.getAllByRole("button", { name: "Add snippet" })[0]!);
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Restart web");
  holdDraftsForLock();
  rerender(<LockableSnippetsPanel aliases={["test-host"]} locked />);
  act(() => window.history.back());
  await waitFor(() => expect(window.location.search).toBe(""));

  rerender(<LockableSnippetsPanel aliases={["test-host"]} locked={false} />);
  await screen.findByRole("button", { name: /Check disk/ });

  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Restart web");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(window.location.search).toBe("?new=1");
});

it("ロックの前から残した下書きを破棄したあとは、ほかのスニペットを開ける", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<LockableSnippetsPanel aliases={["test-host"]} locked={false} />);
  await user.click(await screen.findByRole("button", { name: /Check disk/ }));
  await user.type(screen.getByRole("textbox", { name: "Command" }), " /var");
  holdDraftsForLock();
  rerender(<LockableSnippetsPanel aliases={["test-host"]} locked />);

  rerender(<LockableSnippetsPanel aliases={["test-host"]} locked={false} />);
  await user.click(await screen.findByRole("button", { name: /Check memory/ }));
  await user.click(screen.getByRole("button", { name: "Discard" }));

  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("free -h");
});

it("保存済みの名前に双方向制御文字があるスニペットの下書きは、ロックを解除して一覧を読み終える前も、名前を誤りにしない", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [{ id: "one", name: "Check\u202edisk", command: "df -h", variables: [] }],
    startup: [],
  } as never);
  const user = userEvent.setup();
  const { rerender } = render(<LockableSnippetsPanel aliases={["test-host"]} locked={false} />);
  await user.click(await screen.findByRole("button", { name: /disk/ }));
  await user.type(screen.getByRole("textbox", { name: "Command" }), " /var");
  holdDraftsForLock();
  rerender(<LockableSnippetsPanel aliases={["test-host"]} locked />);
  // 解除のあとの一覧の読み込みを、終わらないままにする。
  vi.mocked(snippetsApi.library).mockReturnValue(new Promise(() => {}));

  rerender(<LockableSnippetsPanel aliases={["test-host"]} locked={false} />);

  expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("Check\u202edisk");
  expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue("df -h /var");
  expect(screen.queryByText(/bidirectional control characters/)).toBeNull();
});

it.each([
  { type: "secret", lost: "secrets" },
  { type: "string", lost: "changes" },
] as const)("変数の値（$type）を入力したままロックすると、値が消えることを伝える", async ({ type, lost }) => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [{ id: "login", name: "Log in", command: "login {{account}}", variables: [{ name: "account", type, required: true }] }],
    startup: [],
  } as never);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Log in/ }));
  expect(holdDraftsForLock()).toBe("nothing");

  await user.type(screen.getByLabelText("account · Value"), "pelican");
  expect(holdDraftsForLock()).toBe(lost);
});
