import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi, type Job, type Preview } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({
  snippetsApi: { library: vi.fn(), preview: vi.fn(), start: vi.fn(), job: vi.fn(), cancel: vi.fn() },
}));

const library = {
  snippets: [
    { id: "alpha", name: "Alpha", command: "uptime", variables: [] },
    { id: "beta", name: "Beta", command: "df -h", variables: [] },
  ],
  startup: [],
} as never;

const preview = {
  snippetId: "alpha",
  evidence: "evidence",
  targets: [
    {
      targetId: "web-1",
      target: { alias: "web-1", hostName: "web-1.example", user: "deploy", port: "22" },
      command: "uptime",
    },
  ],
  actionToken: "token",
  actionExpiresAt: "2026-09-30T00:05:00Z",
} as never;

function runningJob(stdout: string): Job {
  return {
    id: "job-alpha",
    status: "running",
    startedAt: "2026-09-30T00:00:00Z",
    results: [{ targetId: "web-1", alias: "web-1", status: "running", stdout }],
  };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset().mockResolvedValue(library);
  vi.mocked(snippetsApi.preview).mockReset().mockResolvedValue(preview);
  vi.mocked(snippetsApi.start).mockReset().mockResolvedValue(runningJob("first output"));
  vi.mocked(snippetsApi.job).mockReset();
  vi.mocked(snippetsApi.cancel).mockReset();
});

async function startAlpha(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));
  await user.click(await screen.findByRole("button", { name: "Run on these hosts" }));
  expect(await screen.findByText("first output")).toBeInTheDocument();
}

it("keeps the job of a snippet the user has left away when its poll answers late", async () => {
  let answerPoll: (job: Job) => void = () => undefined;
  vi.mocked(snippetsApi.job).mockImplementation(
    () => new Promise<Job>((resolve) => { answerPoll = resolve; }),
  );
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await startAlpha(user);
  await waitFor(() => expect(snippetsApi.job).toHaveBeenCalledTimes(1), { timeout: 2_000 });

  await user.click(screen.getByRole("button", { name: /Beta/ }));
  expect(screen.queryByText("first output")).not.toBeInTheDocument();
  await act(async () => {
    answerPoll(runningJob("late output"));
  });

  expect(screen.queryByText("late output")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
});

it("確認の応答を待つあいだに別のスニペットを開くと、前のスニペットの確認を出さない", async () => {
  let answerPreview: (shown: Preview) => void = () => undefined;
  vi.mocked(snippetsApi.preview).mockImplementation(() => new Promise<Preview>((resolve) => { answerPreview = resolve; }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  await user.click(screen.getByRole("button", { name: /Beta/ }));
  await act(async () => answerPreview(preview));

  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Beta");
  expect(screen.queryByRole("button", { name: "Run on these hosts" })).not.toBeInTheDocument();
});

it("確認の応答を待つあいだにコマンドを変えると、変える前の内容の確認を出さない", async () => {
  let answerPreview: (shown: Preview) => void = () => undefined;
  vi.mocked(snippetsApi.preview).mockImplementation(() => new Promise<Preview>((resolve) => { answerPreview = resolve; }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  await user.type(screen.getByRole("textbox", { name: "Command" }), " -p");
  await act(async () => answerPreview(preview));

  expect(screen.queryByRole("button", { name: "Run on these hosts" })).not.toBeInTheDocument();
});

it("実行の応答を待つあいだに別のスニペットを開くと、前のスニペットの実行結果を出さない", async () => {
  let answerStart: (job: Job) => void = () => undefined;
  vi.mocked(snippetsApi.start).mockImplementation(() => new Promise<Job>((resolve) => { answerStart = resolve; }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));
  await user.click(await screen.findByRole("button", { name: "Run on these hosts" }));

  await user.click(screen.getByRole("button", { name: /Beta/ }));
  await act(async () => answerStart(runningJob("first output")));

  expect(screen.queryByText("first output")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
});

it("失敗の応答が届く前に別のスニペットを開くと、前のスニペットの失敗を出さない", async () => {
  let refuse: (error: Error) => void = () => undefined;
  vi.mocked(snippetsApi.preview).mockImplementation(() => new Promise<Preview>((_resolve, reject) => { refuse = reject; }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  await user.click(screen.getByRole("button", { name: /Beta/ }));
  await act(async () => refuse(new ApiError("invalid_snippet", 400, null)));

  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
  { code: "snippet_preview_changed", status: 409, shown: "The snippet or its targets changed after the preview. Preview it again." },
  { code: "action_token_invalid", status: 403, shown: "The snippet or its targets changed after the preview. Preview it again." },
  { code: "action_token_expired", status: 403, shown: "The review has expired. Review the command again." },
])("確認が使えなくなって実行を断られると（$code）、理由を出し、使えない確認を消す", async ({ code, status, shown }) => {
  vi.mocked(snippetsApi.start).mockRejectedValue(new ApiError(code, status, null));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));
  await user.click(await screen.findByRole("button", { name: "Run on these hosts" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(shown);
  expect(screen.queryByRole("button", { name: "Run on these hosts" })).not.toBeInTheDocument();
});

it("確認を断られると、［実行内容を確認］のある節に理由を出し、閉じられる", async () => {
  vi.mocked(snippetsApi.preview).mockRejectedValue(new ApiError("snippet_not_found", 404, null));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await user.click(await screen.findByRole("button", { name: /Alpha/ }));
  await user.click(screen.getByRole("checkbox", { name: "web-1" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  const runSection = screen.getByRole("region", { name: "Run" });
  const refusal = await within(runSection).findByRole("alert");
  await user.click(within(refusal).getByRole("button", { name: "Hide this notice" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("says in words that the run had finished when a cancel is refused, instead of dropping the refusal", async () => {
  vi.mocked(snippetsApi.job).mockImplementation(() => new Promise<Job>(() => undefined));
  vi.mocked(snippetsApi.cancel).mockRejectedValue(new ApiError("snippet_job_finished", 409, null));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["web-1"]} />);
  await startAlpha(user);

  await user.click(screen.getByRole("button", { name: "Cancel" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("The run finished before it could be cancelled.");
  expect(snippetsApi.cancel).toHaveBeenCalledWith("job-alpha");
});
