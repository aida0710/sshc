import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryPanel } from "./HistoryPanel";
import { configApi, type PendingRecovery } from "../api/config";
import { ApiError } from "../api/client";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { LanguageProvider } from "../i18n/context";
import { UndoneDeletionsContext } from "../undo/deletionUndoContext";

vi.mock("../api/config", async () => {
  const actual = await vi.importActual<typeof import("../api/config")>("../api/config");
  return { ...actual, configApi: { overview: vi.fn(), history: vi.fn(), restore: vi.fn(), recover: vi.fn(), pendingChanges: vi.fn(), pendingRecovery: vi.fn(), discardPending: vi.fn() } };
});

// Monaco does not run in jsdom. The stand-in shows both sides as text so a test can read what is compared.
vi.mock("../editor/loadMonacoEditor", () => ({
  loadMonacoDiffEditor: () => Promise.resolve({
    MonacoDiffEditor: ({ original, modified }: { original: string; modified: string }) => (
      <div><pre data-testid="before">{original}</pre><pre data-testid="after">{modified}</pre></div>
    ),
  }),
}));

const interruptedId = "20260805T115900.000-ffff";

// recoveryOf は、中断した変更をどう片付けられるかの答えを作る。何も渡さなければ、完了も取り消しもできる。
function recoveryOf(overrides: Partial<PendingRecovery> = {}): PendingRecovery {
  return {
    id: interruptedId, canComplete: true, canRollback: true, canDiscard: true,
    files: [
      { path: "config", action: "write", state: "after" },
      { path: "conf.d/10-home.conf", action: "write", state: "before" },
    ],
    ...overrides,
  };
}

const editedOutside = recoveryOf({
  canComplete: false, canRollback: false,
  files: [
    { path: "config", action: "write", state: "changed" },
    { path: "conf.d/10-home.conf", action: "write", state: "before" },
  ],
});

beforeEach(() => {
  vi.mocked(configApi.recover).mockReset();
  vi.mocked(configApi.discardPending).mockReset();
  vi.mocked(configApi.pendingRecovery).mockReset().mockResolvedValue(recoveryOf());
  vi.mocked(configApi.history).mockResolvedValue([{
    id: "20260805T120000.000-abcd",
    operation: "config.host_fields",
    status: "completed",
    startedAt: "2026-08-05T12:00:00Z",
    finishedAt: "2026-08-05T12:00:01Z",
    paths: ["config"],
    restorable: ["config"],
  }] as never);
  vi.mocked(configApi.overview).mockResolvedValue({
    entry: { path: "config", absolute: "/home/tester/.ssh/config" },
    files: [], hosts: [], metadata: { schemaVersion: 10, presets: [{ id: "default" }] }, diagnostics: [], notices: [],
    pending: [{
      id: "20260805T115900.000-ffff",
      operation: "config.file_raw",
      status: "staged",
      startedAt: "2026-08-05T11:59:00Z",
      committed: 1,
      paths: ["config", "conf.d/10-home.conf"],
      canComplete: true,
    }],
  } as never);
});

describe("HistoryPanel", () => {
  it("lists completed transactions and restores one file", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.restore).mockResolvedValue({
      transactionId: "t2", written: ["config"], preview: { operation: "config.restore", diffs: [] },
    });

    render(<HistoryPanel />);

    expect((await screen.findAllByText("Configuration change")).length).toBeGreaterThan(0);
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.queryByText("config.host_fields")).not.toBeInTheDocument();
    expect(screen.queryByText("completed")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Restore config" }));

    await waitFor(() => expect(configApi.restore).toHaveBeenCalledWith("20260805T120000.000-abcd", "config"));
  });

  it("keeps the files of a change of several closed under their count, one to a line with its own button", async () => {
    const user = userEvent.setup();
    const paths = Array.from({ length: 12 }, (_, index) => `connections/fleet/pelican-${index + 1}.conf`);
    vi.mocked(configApi.history).mockResolvedValue([{
      id: "20260805T120000.000-abcd",
      operation: "group.rename",
      status: "completed",
      startedAt: "2026-08-05T12:00:00Z",
      finishedAt: "2026-08-05T12:00:01Z",
      paths: [...paths, "connections/fleet/new.conf"],
      restorable: paths,
    }] as never);
    vi.mocked(configApi.restore).mockResolvedValue({
      transactionId: "t2", written: [paths[2]!], preview: { operation: "config.restore", diffs: [] },
    });
    render(<HistoryPanel />);

    const summary = await screen.findByText("13 files");
    expect(screen.getByText("connections/fleet/pelican-3.conf")).not.toBeVisible();
    await user.click(summary);
    expect(screen.getAllByRole("listitem").filter((item) => item.closest("details") !== null)).toHaveLength(13);
    const line = screen.getByText("connections/fleet/pelican-3.conf").closest("li")!;
    expect(line).toBeVisible();
    expect(within(line).getByRole("button", { name: "Restore connections/fleet/pelican-3.conf" })).toHaveTextContent(/^Restore$/);
    // 変更で新しく作ったファイルには、戻す前の中身が無い。
    expect(within(screen.getByText("connections/fleet/new.conf").closest("li")!).queryByRole("button")).toBeNull();

    await user.click(within(line).getByRole("button"));
    expect(configApi.restore).toHaveBeenCalledWith("20260805T120000.000-abcd", "connections/fleet/pelican-3.conf");
  });

  it("同じファイルを何回変えていても、復元可能なファイルは1件と数える", async () => {
    const change = { operation: "config.host_fields", status: "completed", startedAt: "2026-08-05T12:00:00Z", finishedAt: "2026-08-05T12:00:01Z" };
    vi.mocked(configApi.history).mockResolvedValue([
      { ...change, id: "third", paths: ["config"], restorable: ["config"] },
      { ...change, id: "second", paths: ["config", "conf.d/lab.conf"], restorable: ["config", "conf.d/lab.conf"] },
      { ...change, id: "first", paths: ["config"], restorable: ["config"] },
    ] as never);
    render(<HistoryPanel />);

    const label = await screen.findByText("Restorable files", { selector: "dt" });
    expect(label.parentElement!.querySelector("dd")).toHaveTextContent(/^2$/);
  });

  it("leaves out the interrupted count while nothing is interrupted", async () => {
    vi.mocked(configApi.overview).mockResolvedValue({ pending: [] } as never);
    render(<HistoryPanel />);

    expect(await screen.findByText("Completed changes", { selector: "dt" })).toBeVisible();
    expect(screen.queryByText("Interrupted", { selector: "dt" })).toBeNull();
  });

  it("names sshc's own files only where a person can open them", async () => {
    vi.mocked(configApi.history).mockResolvedValue([{
      id: "20260805T120000.000-abcd",
      operation: "machine.settings.create",
      status: "completed",
      startedAt: "2026-08-05T12:00:00Z",
      finishedAt: "2026-08-05T12:00:01Z",
      paths: ["sshc/machines/14c85e4005beb423.json"],
      restorable: [],
    }] as never);
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    const { unmount } = render(<LanguageProvider initial="ja"><HistoryPanel /></LanguageProvider>);
    expect(await screen.findByText("マシンの設定の変更")).toBeVisible();
    expect(screen.queryByText(/sshc\/machines/u)).toBeNull();
    expect(screen.getByText("変更前のファイルはアプリ内に保存します。")).toBeVisible();
    unmount();
    vi.unstubAllGlobals();

    render(<HistoryPanel />);
    expect(await screen.findByText("sshc/machines/14c85e4005beb423.json")).toBeVisible();
  });

  it("names sshc's own files by what they hold on the Android app's restore buttons", async () => {
    vi.mocked(configApi.history).mockResolvedValue([{
      id: "20260805T120000.000-abcd",
      operation: "metadata.update",
      status: "completed",
      startedAt: "2026-08-05T12:00:00Z",
      finishedAt: "2026-08-05T12:00:01Z",
      paths: ["sshc/metadata.json", "sshc/secrets", "sshc/machines/14c85e4005beb423.json", "config"],
      restorable: ["sshc/metadata.json", "sshc/secrets", "sshc/machines/14c85e4005beb423.json", "config"],
    }] as never);
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    const { unmount } = render(<LanguageProvider initial="ja"><HistoryPanel /></LanguageProvider>);
    await userEvent.click(await screen.findByText("ファイル4件"));
    expect(screen.getByRole("button", { name: "設定を復元" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Vaultを復元" })).toBeVisible();
    expect(screen.getByRole("button", { name: "マシンの設定を復元" })).toBeVisible();
    expect(screen.getByRole("button", { name: "configを復元" })).toBeVisible();
    expect(screen.queryByText(/sshc\//u)).toBeNull();
    unmount();
    vi.unstubAllGlobals();

    render(<LanguageProvider initial="ja"><HistoryPanel /></LanguageProvider>);
    await userEvent.click(await screen.findByText("ファイル4件"));
    expect(screen.getByRole("button", { name: "sshc/metadata.jsonを復元" })).toBeVisible();
  });

  it("shows an interrupted transaction as unfinished and offers both recoveries", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.recover).mockResolvedValue(undefined);

    render(<HistoryPanel />);

    expect(await screen.findByText(/1 of 2 files were written/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Roll back" }));

    await waitFor(() => expect(configApi.recover).toHaveBeenCalledWith("20260805T115900.000-ffff", "rollback"));
  });

  it("opens what the interrupted change writes, keeps a secret file's contents out, and rolls back from there", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.recover).mockResolvedValue(undefined);
    vi.mocked(configApi.pendingChanges).mockResolvedValue({
      id: "20260805T115900.000-ffff",
      files: [
        { path: "config", action: "write", committed: true, contents: "text", beforeExists: true, afterExists: true, before: "Host a\n  Port 22\n", after: "Host a\n  Port 2233\n" },
        { path: "sshc/local-vault-key", action: "write", committed: false, contents: "secret", beforeExists: true, afterExists: true },
      ],
    });

    render(<HistoryPanel />);
    await user.click(await screen.findByRole("button", { name: "View changes" }));

    const dialog = await screen.findByRole("dialog", { name: "What the interrupted change writes: Configuration change" });
    expect(configApi.pendingChanges).toHaveBeenCalledWith("20260805T115900.000-ffff");
    expect(await within(dialog).findByTestId("before")).toHaveTextContent("Port 22");
    expect(within(dialog).getByTestId("after")).toHaveTextContent("Port 2233");

    await user.click(within(dialog).getByRole("button", { name: /sshc\/local-vault-key/ }));
    expect(within(dialog).getByText("This file holds secrets or is kept by sshc for itself, so its contents are not shown. Only that it changes is shown.")).toBeInTheDocument();
    expect(within(dialog).queryByTestId("before")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Roll back" }));
    await waitFor(() => expect(configApi.recover).toHaveBeenCalledWith("20260805T115900.000-ffff", "rollback"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows when the interrupted change started as a date rather than the stored timestamp", async () => {
    render(<HistoryPanel />);

    expect(await screen.findByText(/1 of 2 files were written/)).not.toHaveTextContent("2026-08-05T11:59:00Z");
  });

  it("reads the history again when a deletion made on another screen is undone here", async () => {
    const history = (undoneDeletions: number) => (
      <UndoneDeletionsContext.Provider value={undoneDeletions}><HistoryPanel /></UndoneDeletionsContext.Provider>
    );
    const { rerender } = render(history(0));
    await screen.findByText("Completed");
    vi.mocked(configApi.history).mockClear();

    rerender(history(1));
    await waitFor(() => expect(configApi.history).toHaveBeenCalledTimes(1));
  });

  it("leaves the loading state and reports a history request failure", async () => {
    vi.mocked(configApi.history).mockRejectedValueOnce(new ApiError("history_unavailable", 500, null));

    render(<HistoryPanel />);

    expect(await screen.findByText("The history could not be read. Open the page again."))
      .toBeInTheDocument();
    expect(screen.queryByText("Loading history…")).not.toBeInTheDocument();
  });

  it("keeps completed history visible when the overview request fails", async () => {
    vi.mocked(configApi.overview).mockRejectedValueOnce(new ApiError("overview_unavailable", 500, null));

    render(<HistoryPanel />);

    expect((await screen.findAllByText("Configuration change")).length).toBeGreaterThan(0);
    expect(screen.getByText("The history could not be read. Open the page again."))
      .toBeInTheDocument();
    expect(screen.queryByText("Loading history…")).not.toBeInTheDocument();
  });

  it("中断したあとにファイルが書き換えられた変更は、取り消しと完了の代わりに、理由と記録の破棄を出す", async () => {
    vi.mocked(configApi.pendingRecovery).mockResolvedValue(editedOutside);

    render(<HistoryPanel />);

    expect(await screen.findByRole("button", { name: "Discard the record" })).toBeEnabled();
    expect(screen.getByText(/^config was changed after the interruption/)).toBeVisible();
    // 書き終えた数は、記録からは分からない。
    expect(screen.queryByText(/files were written/)).toBeNull();
    for (const name of ["View changes", "Complete", "Roll back"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("取り消しか完了ができる変更には、記録の破棄を出さない", async () => {
    render(<HistoryPanel />);

    expect(await screen.findByRole("button", { name: "Roll back" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
  });

  it("破棄の前に、ファイルごとの現在の状態と、取り消しも完了もできなくなることを確認する", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockResolvedValue(editedOutside);
    vi.mocked(configApi.discardPending).mockResolvedValue(undefined);
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Discard the record" }));
    const dialog = await screen.findByRole("dialog", { name: "Discard the record of the interrupted change?" });
    expect(dialog).toHaveTextContent(/can no longer be rolled back or completed/);
    expect(dialog).toHaveTextContent(/some may be from before the change and others from after/);
    expect(dialog).toHaveTextContent(/the contents that were still to be written are deleted/);
    const states = within(dialog).getAllByRole("listitem").map((item) => item.textContent);
    expect(states).toEqual(["configNeither before nor after", "conf.d/10-home.confAs before"]);
    expect(configApi.discardPending).not.toHaveBeenCalled();

    vi.mocked(configApi.overview).mockResolvedValue({ pending: [] } as never);
    await user.click(within(dialog).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(configApi.discardPending).toHaveBeenCalledExactlyOnceWith(interruptedId);
    expect(screen.queryByText("Interrupted transactions")).toBeNull();
  });

  it("済んだ削除と移動は、削除済み・移動済みと表示する", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockResolvedValue({
      ...editedOutside,
      files: [
        { path: "config", action: "write", state: "changed" },
        { path: "conf.d/old.conf", action: "remove", state: "after" },
        { path: "keys/id_mirage", target: "keys/work/id_mirage", action: "move", state: "after" },
        { path: "conf.d/10-home.conf", action: "write", state: "after" },
      ],
    });
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Discard the record" }));
    const states = within(await screen.findByRole("dialog")).getAllByRole("listitem").map((item) => item.textContent);
    expect(states).toEqual(["configNeither before nor after", "conf.d/old.confDeleted", "keys/id_mirage → keys/work/id_mirageMoved", "conf.d/10-home.confAs changed"]);
  });

  it("この画面の知らない状態は、不明と表示する", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockResolvedValue({
      ...editedOutside,
      files: [{ path: "config", action: "write", state: "changed" }, { path: "conf.d/10-home.conf", action: "write", state: "a state of a later release" }],
    });
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Discard the record" }));
    const states = within(await screen.findByRole("dialog")).getAllByRole("listitem").map((item) => item.textContent);
    expect(states).toEqual(["configNeither before nor after", "conf.d/10-home.confUnknown"]);
  });

  it("読み込めないファイルがあるあいだは、権限の確認だけを案内し、破棄を出さない", async () => {
    vi.mocked(configApi.pendingRecovery).mockResolvedValue({
      ...editedOutside, canDiscard: false,
      files: [{ path: "config", action: "write", state: "after" }, { path: "conf.d/10-home.conf", action: "write", state: "unreadable" }],
    });
    render(<HistoryPanel />);

    expect(await screen.findByText(/^conf\.d\/10-home\.conf could not be read/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
  });

  it("確認を開くまでに取り消せるようになっていたら、破棄の代わりに取り消しと完了を出す", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockResolvedValueOnce(editedOutside).mockResolvedValue(recoveryOf());
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Discard the record" }));

    expect(await screen.findByRole("button", { name: "Roll back" })).toBeEnabled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
  });

  it("移動されたフォルダに一時ファイルが残っているかもしれないときは、名前を知らせる", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockResolvedValue(editedOutside);
    vi.mocked(configApi.discardPending).mockResolvedValue(undefined);
    render(<HistoryPanel />);
    await user.click(await screen.findByRole("button", { name: "Discard the record" }));
    const dialog = await screen.findByRole("dialog");

    vi.mocked(configApi.overview).mockResolvedValue({ pending: [] } as never);
    vi.mocked(configApi.history).mockResolvedValue([{
      id: interruptedId, operation: "history.discard", status: "completed", startedAt: "2026-08-05T12:10:00Z", finishedAt: "2026-08-05T12:10:00Z",
      paths: ["config", "work/id_mirage", "work/.sshc-20260805T115900.000-ffff-1a2b"],
    }] as never);
    await user.click(within(dialog).getByRole("button", { name: "Discard" }));

    const notice = await screen.findByText(/could not find these temporary files/);
    expect(notice.closest("[role]")).toHaveTextContent("work/.sshc-20260805T115900.000-ffff-1a2b");
  });

  it("空き容量が足りずに取り消せなかったときは、理由を出し、記録の破棄を出さない", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.recover).mockRejectedValue(new ApiError("recovery_storage_full", 507, { code: "recovery_storage_full", message: "" }));
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Roll back" }));

    expect(await screen.findByText(/not enough free space/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
  });

  it("破棄が失敗したら、確認を開いたまま理由を出す", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockResolvedValue(editedOutside);
    vi.mocked(configApi.discardPending).mockRejectedValue(new ApiError("workspace_busy", 409, { code: "workspace_busy", message: "" }));
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Discard the record" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));

    expect(await within(screen.getByRole("dialog")).findByText(/Another sshc process has kept updating/)).toBeVisible();
  });

  it("取り消しがsshcエンジンの中で失敗したら、記録の破棄も選べるようにする", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.recover).mockRejectedValue(new ApiError("internal_error", 500, { code: "internal_error", message: "" }));
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Roll back" }));

    expect(await screen.findByRole("button", { name: "Discard the record" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Roll back" })).toBeEnabled();
  });

  it("時間をおけば通る断りでは、記録の破棄を出さない", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.recover).mockRejectedValue(new ApiError("workspace_busy", 409, { code: "workspace_busy", message: "" }));
    render(<HistoryPanel />);

    await user.click(await screen.findByRole("button", { name: "Roll back" }));

    expect(await screen.findByText(/Another sshc process has kept updating/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
  });

  it("破棄できない変更では、できない理由だけを出す", async () => {
    vi.mocked(configApi.pendingRecovery).mockResolvedValue({ ...editedOutside, canDiscard: false });
    render(<HistoryPanel />);

    expect(await screen.findByText(/a master password change cannot be discarded/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
  });

  it("途中で停止した破棄は、もう一度破棄できる", async () => {
    const pending = (await vi.mocked(configApi.overview)()).pending!;
    vi.mocked(configApi.overview).mockResolvedValue({ pending: [{ ...pending[0]!, status: "discarding", canComplete: false }] } as never);
    vi.mocked(configApi.pendingRecovery).mockResolvedValue(recoveryOf({ canComplete: false, canRollback: false }));
    render(<HistoryPanel />);

    expect(await screen.findByText(/Discarding the record stopped partway/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Discard the record" })).toBeEnabled();
  });

  it("片付け方を答えない古いsshcエンジンでは、これまでどおり取り消しと完了を出し、失敗しても破棄は出さない", async () => {
    const user = userEvent.setup();
    vi.mocked(configApi.pendingRecovery).mockRejectedValue(new ApiError("invalid_request", 400, { code: "invalid_request", message: "" }));
    vi.mocked(configApi.recover).mockRejectedValue(new ApiError("internal_error", 500, { code: "internal_error", message: "" }));
    render(<HistoryPanel />);

    expect(await screen.findByRole("button", { name: "View changes" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Complete" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Roll back" }));
    expect(await screen.findByText(/The sshc engine failed unexpectedly/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard the record" })).toBeNull();
    expect(screen.queryByText("The history could not be read. Open the page again.")).toBeNull();
  });
});
