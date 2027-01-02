import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdDraftsForLock } from "../routing/draftsAcrossLock";
import { ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/context";
import { showRunTargetForTests } from "../settings/settingsStore";
import { vaultStatus } from "../testing/vaultStatus";
import type { NavigationBlocker } from "../routing/useSectionRoute";
import { clipboard } from "../ui/clipboard";
import { formatDateTime } from "../ui/format";
import { ToastProvider } from "../ui/ToastProvider";
import { SyncPanel } from "./SyncPanel";
import type { PullResponse, SyncStatus } from "../api/sync";
import type { SyncPanelApi } from "./SyncPanel";

afterEach(() => {
  vi.restoreAllMocks();
});

const unconfigured: SyncStatus = {
  configured: false,
  keyConfigured: false,
  locked: false,
  auto: { enabled: false, phase: "idle" },
  endpoint: "",
  bucket: "",
  synced: false,
  direction: "both",
};
const configured: SyncStatus = {
  configured: true,
  keyConfigured: true,
  locked: false,
  auto: { enabled: false, phase: "idle" },
  endpoint: "https://acc.r2.cloudflarestorage.com",
  bucket: "sshc",
  synced: true,
  direction: "both",
  lastSyncedAt: "2026-08-05T00:00:00Z",
  fileCount: 7,
};
const bucketStatus = {
  checkedAt: "2026-08-25T01:55:00Z",
  localIsLive: true,
  historyTruncated: false,
  live: {
    key: "workspace.tar.gz.enc",
    size: 900,
    lastModified: "2026-08-25T01:54:00Z",
  },
  history: [
    {
      key: "snapshots/2026-08-25-015400-aabbcc-000001.tar.gz.enc",
      size: 900,
      lastModified: "2026-08-25T01:54:00Z",
    },
  ],
};

const exportedDocument = '{"sshcSyncSettings":1,"sealed":"c3NoYw=="}';

const historyRevision = "a".repeat(64);
const historyStatus = {
  checkedAt: "2026-08-25T01:55:00Z",
  historyTruncated: false,
  downloadTruncated: false,
  downloadedBytes: 1800,
  skipped: 0,
  revisions: [
    {
      key: "snapshots/2026-08-25-015400-aabbcc-000001.tar.gz.enc",
      revision: historyRevision,
      message: "Update config",
      createdAt: "2026-08-25T01:54:00Z",
      origin: "opaque-device-a",
      fileCount: 7,
      size: 900,
      lastModified: "2026-08-25T01:54:00Z",
      relation: "head" as const,
    },
  ],
};

function buildApi(
  status: SyncStatus,
  pull: PullResponse,
  overrides: Partial<SyncPanelApi> = {},
): SyncPanelApi {
  return {
    syncStatus: vi.fn().mockResolvedValue(status),
    checkSyncSetup: vi.fn().mockResolvedValue({
      state: "empty",
      historyPresent: false,
      checkedAt: "2026-08-26T00:00:00Z",
    }),
    completeSyncSetup: vi.fn().mockResolvedValue({
      status: { ...status, configured: true, keyConfigured: true },
      generatedKey: "ABCD-EFGH-JKMP-QRST-VWXY-Z012",
    }),
    exportSyncSetup: vi.fn().mockResolvedValue({
      document: exportedDocument,
      keyGenerated: true,
      qrRows: Array.from({ length: 21 }, () => "101010101010101010101"),
    }),
    importSyncSetup: vi.fn().mockResolvedValue({
      status: { ...status, configured: true, keyConfigured: true },
    }),
    syncPushDraft: vi.fn().mockResolvedValue({
      message: "Update config",
      added: 0,
      modified: 1,
      removed: 0,
      paths: { added: [], modified: ["config"], removed: [] },
    }),
    syncExclusions: vi.fn().mockResolvedValue({
      document: "*.tmp\n",
      usingDefaults: true,
      candidates: [
        { path: "config", ignored: false },
        { path: "cache/session.tmp", ignored: true },
      ],
    }),
    saveSyncExclusions: vi.fn().mockResolvedValue({
      document: "*.tmp\n",
      usingDefaults: false,
      candidates: [],
    }),
    pushSnapshot: vi.fn().mockResolvedValue({
      status: { ...status, synced: true },
      result: {
        summary: measuredSummary,
        objectCount: 2,
        uploadedBytes: 1800,
        completedAt: "2026-08-12T01:02:04Z",
      },
    }),
    pullSnapshot: vi.fn().mockResolvedValue(pull),
    syncBucketStatus: vi.fn().mockResolvedValue(bucketStatus),
    syncHistory: vi.fn().mockResolvedValue(historyStatus),
    diffSyncHistory: vi.fn().mockResolvedValue({
      added: [],
      modified: [],
      removed: [],
      downloadedBytes: 1800,
    }),
    forcePushSnapshot: vi.fn().mockResolvedValue({
      status,
      result: {
        summary: measuredSummary,
        objectCount: 2,
        uploadedBytes: 1800,
        completedAt: "2026-08-25T01:56:00Z",
      },
    }),
    ...overrides,
  } as unknown as SyncPanelApi;
}

const measuredSummary = {
  createdAt: "2026-08-12T01:02:03Z",
  fileCount: 7,
  sourceBytes: 1200,
  snapshotBytes: 900,
};

const nothingToDo: PullResponse = {
  applied: false,
  conflicts: [],
  written: [],
  added: [],
  removed: [],
  summary: measuredSummary,
  downloadedBytes: 900,
  completedAt: "2026-08-12T01:02:04Z",
  remoteETag: '"generation-1"',
  remoteRevision: historyRevision,
};

describe("SyncPanel", () => {
  it("puts each sync field's name above it on narrow screens and beside it on wide ones", async () => {
    const { container } = render(
      <SyncPanel api={buildApi(unconfigured, nothingToDo)} />,
    );

    const endpoint = await screen.findByLabelText("Endpoint");
    expect(endpoint.closest("label")).toHaveClass("grid", "lg:grid-cols-subgrid");
    expect(container.firstElementChild).toHaveClass(
      "[&_button]:min-h-10",
      "md:[&_button]:min-h-0",
    );
  });

  it("shows a retry action when the sync status cannot be loaded", async () => {
    const syncStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(configured);
    const api = buildApi(configured, nothingToDo, { syncStatus });

    render(<SyncPanel api={api} />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Reading the sync settings",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The sync settings could not be read",
    );
    expect(
      screen.queryByText("Reading the sync settings…"),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByText("https://acc.r2.cloudflarestorage.com/sshc"),
    ).toBeInTheDocument();
    expect(syncStatus).toHaveBeenCalledTimes(2);
  });

  it("says what travels before the form asks for anything, and who could read it on request", async () => {
    render(<SyncPanel api={buildApi(unconfigured, nothingToDo)} />);

    expect(
      await screen.findByText(/Private keys may be included/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(
      screen.getByText(/guess the encryption key offline/),
    ).toBeInTheDocument();
  });

  it("reads the current object and dated history from the bucket", async () => {
    const api = buildApi(configured, nothingToDo);
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByRole("heading", { name: "Bucket status" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("workspace.tar.gz.enc")).toBeInTheDocument();
    expect(
      screen.getByText("snapshots/2026-08-25-015400-aabbcc-000001.tar.gz.enc"),
    ).toBeInTheDocument();
    expect(api.syncBucketStatus).toHaveBeenCalledTimes(1);

    await userEvent.click(
      screen.getByRole("button", { name: "Refresh bucket status" }),
    );
    await waitFor(() => expect(api.syncBucketStatus).toHaveBeenCalledTimes(2));
  });

  it("shows sync, bucket and history times as local dates instead of the engine's timestamps", async () => {
    const api = buildApi(configured, nothingToDo);
    render(<SyncPanel api={api} />);

    const lastSynced = `Last synced ${formatDateTime("2026-08-05T00:00:00Z", "en")}, 7 files.`;
    expect(await screen.findAllByText(lastSynced)).toHaveLength(1);
    expect(await screen.findByText(`Bucket checked at ${formatDateTime("2026-08-25T01:55:00Z", "en")}.`)).toBeInTheDocument();
    expect(await screen.findByText(new RegExp(`^${formatDateTime("2026-08-25T01:54:00Z", "en")} · 7 files`))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it("shows only the five newest bucket objects until history is expanded", async () => {
    const history = Array.from({ length: 8 }, (_, index) => ({
      key: `snapshots/history-${index}.tar.gz.enc`,
      size: 900 + index,
      lastModified: `2026-08-25T01:${String(59 - index).padStart(2, "0")}:00Z`,
    }));
    const api = buildApi(configured, nothingToDo, {
      syncBucketStatus: vi.fn().mockResolvedValue({
        ...bucketStatus,
        history,
      }),
    });
    render(<SyncPanel api={api} />);

    expect(await screen.findByText(/latest 5 of 8 entries/i)).toBeInTheDocument();
    expect(screen.getByText("snapshots/history-4.tar.gz.enc")).toBeInTheDocument();
    expect(screen.queryByText("snapshots/history-5.tar.gz.enc")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show all history" }));
    expect(screen.getByText("snapshots/history-7.tar.gz.enc")).toBeInTheDocument();
  });

  it("does not offer a push when the local workspace is unchanged", async () => {
    const api = buildApi(configured, nothingToDo, {
      syncPushDraft: vi.fn().mockResolvedValue({
        message: "Record current workspace",
        added: 0,
        modified: 0,
        removed: 0,
        paths: { added: [], modified: [], removed: [] },
      }),
    });
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByText("There are no local changes to push."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Push the client's settings" }),
    ).toBeDisabled();
  });

  it("speaks of the remote session's machine by its connection name while one is chosen", async () => {
    showRunTargetForTests("bastion");
    render(<LanguageProvider initial="en"><SyncPanel api={buildApi(configured, nothingToDo)} /></LanguageProvider>);

    expect(await screen.findByRole("button", { name: "Push bastion's settings" })).toBeInTheDocument();
  });

  it("compares and restores one encrypted revision without rewinding the remote head", async () => {
    const historyKey = "snapshots/2026-08-25-015400-aabbcc-000001.tar.gz.enc";
    const pullSnapshot = vi.fn().mockResolvedValue({
      ...nothingToDo,
      written: ["config"],
    });
    const diffSyncHistory = vi.fn().mockResolvedValue({
      added: ["connections/new.conf"],
      modified: ["config"],
      removed: ["connections/old.conf"],
      downloadedBytes: 1800,
    });
    const api = buildApi(configured, nothingToDo, {
      pullSnapshot,
      diffSyncHistory,
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: /aaaaaaaaaaaa.*HEAD/i }),
    );
    await waitFor(() =>
      expect(diffSyncHistory).toHaveBeenCalledWith(historyKey),
    );
    expect(await screen.findByText("Added · 1")).toBeInTheDocument();
    expect(screen.getByText("Modified · 1")).toBeInTheDocument();
    expect(screen.getByText("Removed · 1")).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Preview restoring this revision" }),
    );
    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: false,
        historyKey,
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Apply the snapshot" }),
    );
    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: true,
        historyKey,
        expected: expect.objectContaining({ remoteRevision: historyRevision }),
      }),
    );
  });

  describe("過去のスナップショットを復元した直後", () => {
    const pastCreatedAt = "2026-08-24T18:00:00Z";
    const withPast = { ...historyStatus, revisions: [
      ...historyStatus.revisions,
      { ...historyStatus.revisions[0]!, key: "snapshots/past.tar.gz.enc", revision: "c".repeat(64), createdAt: pastCreatedAt, message: "Add hosts", relation: "ancestor" as const },
    ] };
    const noChanges = { message: "Record current workspace", added: 0, modified: 0, removed: 0, paths: { added: [], modified: [], removed: [] } };
    const restored: SyncStatus = { ...configured, lastOperation: {
      kind: "apply", completedAt: "2026-08-25T02:00:00Z", summary: { createdAt: pastCreatedAt, fileCount: 7, sourceBytes: 1200, snapshotBytes: 900 },
    } };
    const guidance = /復元した内容を他のマシンへ送信するには、［強制送信］を使用してください。/;

    function restoringApi(overrides: Partial<SyncPanelApi> = {}): SyncPanelApi {
      return buildApi(configured, { ...nothingToDo, written: ["config"] }, {
        syncStatus: vi.fn().mockResolvedValueOnce(configured).mockResolvedValue(restored),
        syncHistory: vi.fn().mockResolvedValue(withPast),
        syncPushDraft: vi.fn().mockResolvedValue(noChanges),
        diffSyncHistory: vi.fn().mockResolvedValue({ added: [], modified: ["config"], removed: [], downloadedBytes: 1800 }),
        ...overrides,
      });
    }

    async function restorePast(api: SyncPanelApi): Promise<HTMLElement> {
      render(<LanguageProvider initial="ja"><SyncPanel api={api} /></LanguageProvider>);
      await userEvent.click(await screen.findByRole("button", { name: /cccccccccccc/ }));
      const sending = screen.getByRole("region", { name: "送信" });
      expect(within(sending).getByText("送信するローカル変更はありません。")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "このスナップショットの復元を確認" }));
      await userEvent.click(await screen.findByRole("button", { name: "スナップショットを適用" }));
      return sending;
    }

    it("送信の欄で、［強制送信］を使うことを案内する", async () => {
      const sending = await restorePast(restoringApi());
      expect(await within(sending).findByText(guidance)).toBeInTheDocument();
    });

    it("履歴とバケットの状態を読み直しているあいだも、案内を消さない", async () => {
      const neverAnswers = () => new Promise<never>(() => undefined);
      const sending = await restorePast(restoringApi({
        syncHistory: vi.fn().mockResolvedValueOnce(withPast).mockImplementation(neverAnswers),
        syncBucketStatus: vi.fn().mockResolvedValueOnce(bucketStatus).mockImplementation(neverAnswers),
      }));
      expect(await within(sending).findByText(guidance)).toBeInTheDocument();
    });

    it("強制送信したら、案内を消す", async () => {
      const pushed: SyncStatus = { ...configured, lastOperation: { ...restored.lastOperation!, kind: "push" } };
      const api = restoringApi({
        forcePushSnapshot: vi.fn().mockResolvedValue({ status: pushed, result: {
          summary: measuredSummary, objectCount: 2, uploadedBytes: 1800, completedAt: "2026-08-25T02:01:00Z", added: [], modified: [], removed: [],
        } }),
      });
      const sending = await restorePast(api);
      await within(sending).findByText(guidance);

      await userEvent.click(screen.getByRole("button", { name: "強制送信" }));
      await userEvent.click(screen.getByRole("checkbox", { name: /置き換えることを理解しました/ }));
      await userEvent.click(screen.getByRole("button", { name: "リモートスナップショットを置き換える" }));

      await waitFor(() => expect(within(sending).queryByText(guidance)).not.toBeInTheDocument());
      expect(within(sending).getByText("送信するローカル変更はありません。")).toBeInTheDocument();
    });
  });

  it("requires explicit confirmation before replacing the remote snapshot", async () => {
    const api = buildApi(configured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Force send" }),
    );
    const replace = screen.getByRole("button", {
      name: "Replace the remote snapshot",
    });
    expect(replace).toBeDisabled();
    await userEvent.click(
      screen.getByRole("checkbox", { name: /current remote snapshot/i }),
    );
    expect(replace).toBeEnabled();
    await userEvent.click(replace);
    await waitFor(() =>
      expect(api.forcePushSnapshot).toHaveBeenCalledWith("Update config"),
    );
  });

  it("shows a failed force send once, inside the dialog it was confirmed in", async () => {
    const api = buildApi(configured, nothingToDo, {
      forcePushSnapshot: vi.fn().mockRejectedValue(new Error("sync_test_failure")),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(await screen.findByRole("button", { name: "Force send" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /current remote snapshot/i }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Replace the remote snapshot" }));

    expect(await within(dialog).findByText(/could not be replaced/)).toBeInTheDocument();
    expect(screen.getAllByText(/could not be replaced/)).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("traps focus in the force-send dialog and restores it after Escape", async () => {
    const user = userEvent.setup();
    const api = buildApi(configured, nothingToDo);
    render(<SyncPanel api={api} />);

    const opener = await screen.findByRole("button", { name: "Force send" });
    await user.click(opener);
    const dialog = screen.getByRole("dialog");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const confirmation = within(dialog).getByRole("checkbox", { name: /current remote snapshot/i });
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.tab({ shift: true });
    expect(confirmation).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("starts with the generated message and sends the user's edit", async () => {
    const pushSnapshot = vi.fn().mockResolvedValue({
      status: configured,
      result: {
        summary: measuredSummary,
        objectCount: 2,
        uploadedBytes: 1800,
        completedAt: "2026-08-25T02:00:00Z",
      },
    });
    const api = buildApi(configured, nothingToDo, { pushSnapshot });
    render(<SyncPanel api={api} />);

    const message = await screen.findByLabelText("Commit message");
    expect(message).toHaveValue("Update config");
    await userEvent.clear(message);
    expect(
      screen.getByRole("button", { name: "Push the client's settings" }),
    ).toBeDisabled();
    await userEvent.type(message, "Refresh production hosts");
    expect(
      screen.getByRole("button", { name: "Push the client's settings" }),
    ).toBeEnabled();
    await userEvent.click(
      screen.getByRole("button", { name: "Push the client's settings" }),
    );
    await waitFor(() =>
      expect(pushSnapshot).toHaveBeenCalledWith("Refresh production hosts"),
    );
    expect(await screen.findByText("Update config")).toBeInTheDocument();
  });

  it("configures a bucket and clears the credentials from the form", async () => {
    const api = buildApi(unconfigured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://acc.r2.cloudflarestorage.com",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Verify and save" }),
    );

    await waitFor(() =>
      expect(api.completeSyncSetup).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: "https://acc.r2.cloudflarestorage.com",
          bucket: "sshc",
          path: "",
          region: "",
          accessKeyId: "AKID",
          secretAccessKey: "the-secret",
          direction: "both",
          expectedState: "empty",
        }),
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByLabelText("Secret access key"),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Edit bucket settings" }),
    ).toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("the-secret");
  });

  it("sets the machine up from an exported file and the encryption key, without the bucket form", async () => {
    const api = buildApi(unconfigured, nothingToDo);
    const { container } = render(<ToastProvider><SyncPanel api={api} /></ToastProvider>);

    await screen.findByRole("heading", { name: "Import exported settings" });
    const chooser = container.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(chooser!, new File([exportedDocument], "sshc-sync-settings.json", { type: "application/json" }));
    await userEvent.type(await screen.findByLabelText("Encryption key"), "AB12-CD34-EF56-GH78-JK90-MN12");
    // The bucket form steps aside, so there is one direction to choose and one way forward.
    expect(screen.queryByLabelText("Endpoint")).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Direction"), "pull");
    await userEvent.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() =>
      expect(api.importSyncSetup).toHaveBeenCalledWith({
        document: exportedDocument,
        key: "AB12-CD34-EF56-GH78-JK90-MN12",
        direction: "pull",
      }),
    );
    expect(await screen.findByText("Settings imported.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Import exported settings" })).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toContain("AB12-CD34");
  });

  it("says the typed key is wrong when it does not open the exported settings", async () => {
    const api = buildApi(unconfigured, nothingToDo, {
      importSyncSetup: vi.fn().mockRejectedValue(new ApiError("wrong_passphrase", 403, null)),
    });
    const { container } = render(<SyncPanel api={api} />);

    await screen.findByRole("heading", { name: "Import exported settings" });
    await userEvent.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, new File([exportedDocument], "sshc-sync-settings.json"));
    await userEvent.type(await screen.findByLabelText("Encryption key"), "ZZ12-CD34-EF56-GH78-JK90-MN12");
    await userEvent.click(screen.getByRole("button", { name: "Import" }));

    expect(await screen.findByText("This encryption key cannot open the exported settings.")).toBeInTheDocument();
    // The document and the key stay, so the key can be corrected and sent again.
    expect(screen.getByLabelText("Encryption key")).toHaveValue("ZZ12-CD34-EF56-GH78-JK90-MN12");
  });

  it("exports the settings as a QR code only when asked, and puts it away on close", async () => {
    const api = buildApi(configured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.click(await screen.findByText("Manage sync settings"));
    expect(screen.queryByRole("img", { name: "QR code of the sync settings" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(await screen.findByRole("img", { name: "QR code of the sync settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save to file" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("img", { name: "QR code of the sync settings" })).not.toBeInTheDocument();
  });

  it("offers the first push as soon as setup finishes", async () => {
    const api = buildApi(unconfigured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.type(await screen.findByLabelText("Endpoint"), "https://acc.r2.cloudflarestorage.com");
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(screen.getByLabelText("Secret access key"), "the-secret");
    await userEvent.click(await screen.findByRole("button", { name: "Check connection" }));
    await userEvent.click(await screen.findByRole("button", { name: "Verify and save" }));

    expect(await screen.findByLabelText("Commit message")).toHaveValue("Update config");
    expect(screen.getByRole("button", { name: "Push the client's settings" })).toBeEnabled();
  });

  it("keeps configured credentials collapsed until they need editing", async () => {
    render(
      <SyncPanel api={buildApi(configured, nothingToDo)} />,
    );

    await screen.findByText("Manage sync settings");
    const summary = screen
      .getByText("Manage sync settings")
      .closest("summary") as HTMLElement;
    expect(summary).not.toBeNull();
    const settings = summary.closest("details");
    expect(settings).not.toHaveAttribute("open");
    expect(summary.querySelector("[data-icon='chevronRight']")).toHaveAttribute("aria-hidden", "true");
    expect(
      screen.queryByLabelText("Secret access key"),
    ).not.toBeInTheDocument();
    await userEvent.click(summary);
    expect(settings).toHaveAttribute("open");
    expect(settings).toContainElement(
      screen.getByRole("heading", { name: "Bucket" }),
    );
    expect(settings).toContainElement(
      screen.getByRole("heading", { name: "Encryption key" }),
    );
    expect(settings).not.toContainElement(
      screen.getByText("Details and history").closest("summary"),
    );
    expect(
      screen.getByText("https://acc.r2.cloudflarestorage.com/sshc"),
    ).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit bucket settings" }),
    );
    expect(screen.getByLabelText("Endpoint")).toHaveValue(
      "https://acc.r2.cloudflarestorage.com",
    );
    expect(screen.getByLabelText("Bucket name")).toHaveValue("sshc");
    expect(screen.getByLabelText("Secret access key")).toHaveValue("");
  });

  it("バケットの設定を編集する欄では、接続を確認するボタンを、編集のキャンセルより右に置く", async () => {
    render(<SyncPanel api={buildApi(configured, nothingToDo)} />);
    await userEvent.click(await screen.findByText("Manage sync settings"));
    await userEvent.click(await screen.findByRole("button", { name: "Edit bucket settings" }));

    const buttons = screen.getByRole("button", { name: "Check connection" }).parentElement!;
    expect(within(buttons).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel editing", "Check connection"]);
  });

  it("names the end of the saved access key ID while the bucket settings are edited", async () => {
    render(<SyncPanel api={buildApi({ ...configured, accessKeySuffix: "QWXYZ" }, nothingToDo)} />);
    await userEvent.click(await screen.findByText("Manage sync settings"));
    await userEvent.click(await screen.findByRole("button", { name: "Edit bucket settings" }));
    expect(screen.getByText("The saved access key ID ends in QWXYZ.")).toBeVisible();
  });

  it("sends the region it was given", async () => {
    const api = buildApi(unconfigured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://s3.eu-west-2.amazonaws.com",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Region"), "eu-west-2");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );

    await waitFor(() =>
      expect(api.checkSyncSetup).toHaveBeenCalledWith(
        expect.objectContaining({ region: "eu-west-2" }),
      ),
    );
  });

  it("does not show transfer controls before setup is complete", async () => {
    render(<SyncPanel api={buildApi(unconfigured, nothingToDo)} />);

    expect(
      await screen.findByRole("button", { name: "Check connection" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Push the client's settings" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Check for changes" }),
    ).not.toBeInTheDocument();
  });

  it("previews before it applies", async () => {
    const api = buildApi(configured, {
      ...nothingToDo,
      applied: false,
      conflicts: [],
      written: ["config", "connections/work/lon.conf"],
      removed: ["connections/old.conf"],
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );

    await waitFor(() =>
      expect(api.pullSnapshot).toHaveBeenCalledWith({
        apply: false,
      }),
    );
    expect(
      await screen.findByText("connections/work/lon.conf"),
    ).toBeInTheDocument();
    expect(screen.getByText("connections/old.conf")).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("checkbox", { name: /overwrite files in ~\/.ssh/i }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Apply the snapshot" }),
    );
    await waitFor(() =>
      expect(api.pullSnapshot).toHaveBeenLastCalledWith({
        apply: true,
        expected: expect.objectContaining({ remoteRevision: historyRevision }),
      }),
    );
  });

  it("traps focus in the pull preview and restores it after Escape", async () => {
    const user = userEvent.setup();
    const api = buildApi(configured, {
      ...nothingToDo,
      applied: false,
      conflicts: [],
      written: ["config"],
      removed: [],
    });
    render(<SyncPanel api={api} />);

    const opener = await screen.findByRole("button", { name: "Check for changes" });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const apply = within(dialog).getByRole("button", { name: "Apply the snapshot" });
    await waitFor(() => expect(cancel).toHaveFocus());

    await user.tab({ shift: true });
    expect(apply).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("shows a conflict and refuses to apply it", async () => {
    const api = buildApi(configured, {
      ...nothingToDo,
      applied: false,
      conflicts: [
        {
          path: "config",
          changedHere: true,
          changedThere: true,
          baseMode: "0600",
          localMode: "0700",
          remoteMode: "0600",
        },
      ],
      written: [],
      removed: [],
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );

    expect(
      await screen.findByText(/changed on the client and another machine/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Permissions: last sync 0600 · the client 0700 · remote 0600",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply the snapshot" }),
    ).toBeDisabled();
  });

  it("says so when there is nothing to do", async () => {
    const api = buildApi(configured, nothingToDo);
    render(<ToastProvider><SyncPanel api={api} /></ToastProvider>);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );

    expect(
      await screen.findByText(/settings already match the snapshot/),
    ).toBeInTheDocument();
  });

  it("shows the measured push result instead of only saying it succeeded", async () => {
    const api = buildApi(configured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Push the client's settings" }),
    );

    expect(
      await screen.findByRole("heading", { name: "This push" }),
    ).toBeInTheDocument();
    expect(screen.getByText("7 files · 1.2 kB")).toBeInTheDocument();
    expect(
      screen.getByText("S3 transfer 1.8 kB (2 objects, history + live)"),
    ).toBeInTheDocument();
  });

  it("shows preview and apply as two separately measured downloads", async () => {
    const preview = { ...nothingToDo, written: ["config"] };
    const applied = {
      ...preview,
      applied: true,
      completedAt: "2026-08-12T01:03:00Z",
    };
    const api = buildApi(configured, preview, {
      pullSnapshot: vi
        .fn()
        .mockResolvedValueOnce(preview)
        .mockResolvedValueOnce(applied),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Pull preview" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Downloaded 900 B · 1.2 kB after opening"),
    ).toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole("button", { name: "Apply the snapshot" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Apply result" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Downloaded again for apply: 900 B"),
    ).toBeInTheDocument();
  });

  it("shows a persisted operation as the previous success after reload", async () => {
    const lastOperation = {
      kind: "push" as const,
      summary: measuredSummary,
      objectCount: 2,
      uploadedBytes: 1800,
      completedAt: "2026-08-12T01:02:04Z",
    };
    render(
      <SyncPanel
        api={buildApi({ ...configured, lastOperation }, nothingToDo)}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Previous success" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("S3 transfer 1.8 kB (2 objects, history + live)"),
    ).toBeInTheDocument();
  });

  it("keeps the previous success separate when a later push fails partway", async () => {
    const lastOperation = {
      kind: "push" as const,
      summary: measuredSummary,
      objectCount: 2,
      uploadedBytes: 1800,
      completedAt: "2026-08-12T01:02:04Z",
    };
    const api = buildApi({ ...configured, lastOperation }, nothingToDo, {
      pushSnapshot: vi
        .fn()
        .mockRejectedValue(new ApiError("sync_remote_moved", 409, null)),
    });
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByRole("heading", { name: "Previous success" }),
    ).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: "Push the client's settings" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /another machine sent changes first/i,
    );
    expect(
      screen.getByRole("heading", { name: "Previous success" }),
    ).toBeInTheDocument();
  });

  // バケットの設定を編集しているあいだに［方向を変更］で方向を変えても、編集を保存すると開いたときの方向に
  // 戻さない。設定したあとの方向は、送る変更を確かめるダイアログだけで変える。
  it("keeps the direction changed in the dialog when the edited bucket is saved", async () => {
    let direction: SyncStatus["direction"] = "both";
    const api = buildApi(configured, nothingToDo, {
      syncStatus: vi.fn(() => Promise.resolve({ ...configured, direction })),
      setSyncDirection: vi.fn((next: SyncStatus["direction"]) => {
        direction = next;
        return Promise.resolve({ ...configured, direction });
      }),
    });
    render(<SyncPanel api={api} />);
    await userEvent.click(await screen.findByText("Manage sync settings"));
    await userEvent.click(await screen.findByRole("button", { name: "Edit bucket settings" }));

    await userEvent.click(screen.getByRole("button", { name: "Change direction" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.selectOptions(within(dialog).getByLabelText("Direction"), "pull");
    await userEvent.click(within(dialog).getByRole("button", { name: "Change direction" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(screen.getByLabelText("Secret access key"), "the-secret");
    await userEvent.click(screen.getByRole("button", { name: "Check connection" }));
    await userEvent.click(await screen.findByRole("button", { name: "Verify and save" }));

    await waitFor(() =>
      expect(api.completeSyncSetup).toHaveBeenCalledWith(expect.objectContaining({ direction: "pull" })),
    );
  });

  it("sends the chosen direction with the bucket", async () => {
    const api = buildApi(unconfigured, nothingToDo);
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://acc.r2.cloudflarestorage.com",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.selectOptions(screen.getByLabelText("Direction"), "pull");
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Verify and save" }),
    );

    await waitFor(() =>
      expect(api.completeSyncSetup).toHaveBeenCalledWith(
        expect.objectContaining({ direction: "pull" }),
      ),
    );
  });

  it("offers no push on a machine set to receive only, and says why", async () => {
    const syncNow = vi
      .fn()
      .mockResolvedValue({ ...configured, direction: "pull" });
    const api = buildApi({ ...configured, direction: "pull" }, nothingToDo, {
      syncNow,
    });
    render(<SyncPanel api={api} />);

    const sync = await screen.findByRole("button", { name: "Receive now" });
    expect(
      screen.getByRole("button", { name: "Check for changes" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Push the client's settings" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Commit message")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Changes on the client are never pushed/),
    ).toBeInTheDocument();
    expect(api.syncPushDraft).not.toHaveBeenCalled();

    await userEvent.click(sync);
    await waitFor(() => expect(syncNow).toHaveBeenCalledOnce());
  });

  describe("概要のボタン", () => {
    const stoppedByRemote = { enabled: true, phase: "blocked", detail: "remote_moved" } as const;
    const idle = { enabled: true, phase: "idle" } as const;

    it.each([
      { direction: "both", auto: idle, buttons: ["今すぐ同期", "変更を確認", "強制受信", "強制送信"] },
      { direction: "pull", auto: idle, buttons: ["今すぐ受信", "変更を確認", "強制受信"] },
      { direction: "push", auto: idle, buttons: ["今すぐ送信", "変更を確認", "強制送信"] },
      { direction: "both", auto: stoppedByRemote, buttons: ["現在のリモートを確認", "強制送信"] },
      { direction: "pull", auto: stoppedByRemote, buttons: ["現在のリモートを確認"] },
      { direction: "push", auto: stoppedByRemote, buttons: ["今すぐ送信", "変更を確認", "強制送信"] },
    ] as const)("方向が$directionで状態が$auto.phaseなら、同じ動きのボタンを重ねずに出す", async ({ direction, auto, buttons }) => {
      render(<LanguageProvider initial="ja"><SyncPanel api={buildApi({ ...configured, direction, auto }, nothingToDo)} /></LanguageProvider>);

      const overview = (await screen.findByRole("heading", { name: "同期" })).closest("section")!;
      const shown = within(overview).getAllByRole("button").map((button) => button.textContent);
      expect(shown.filter((name) => name !== "方向を変更")).toEqual(buttons);
      // 画面全体でも、変更を確認するボタンは1つにする。
      expect(screen.queryAllByRole("button", { name: /変更を確認/ })).toHaveLength(buttons.includes("変更を確認" as never) ? 1 : 0);
    });

    it("目立つ色のボタンは、たたんだ設定の外では1つだけにする", async () => {
      render(<LanguageProvider initial="ja"><SyncPanel api={buildApi(configured, nothingToDo)} /></LanguageProvider>);

      const now = await screen.findByRole("button", { name: "今すぐ同期" });
      const primary = screen.getAllByRole("button").filter((button) => button.className.includes("bg-accent") && button.closest("details") === null);
      expect(primary.map((button) => button.textContent)).toEqual([now.textContent]);
    });
  });

  describe("失敗の知らせ", () => {
    const refused = (code = "bucket_refused") => vi.fn().mockRejectedValue(new ApiError(code, 502, null));
    const japanese = (api: SyncPanelApi) => render(<LanguageProvider initial="ja"><SyncPanel api={api} /></LanguageProvider>);

    // 押したボタンの後ろで、次のボタンより前にあれば、そのボタンの知らせとして読める。
    async function expectAlertRightAfter(button: HTMLElement) {
      const alert = await screen.findByRole("alert");
      expect(button.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(alert.closest("section")).toBe(button.closest("section"));
      const between = screen.getAllByRole("heading").filter((heading) =>
        (button.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
        (heading.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
      expect(between).toEqual([]);
      return alert;
    }

    async function fillBucket() {
      await userEvent.type(await screen.findByLabelText("エンドポイント"), "https://acc.r2.cloudflarestorage.com");
      await userEvent.type(screen.getByLabelText("バケット名"), "sshc");
      await userEvent.type(screen.getByLabelText("アクセスキーID"), "AKID");
      await userEvent.type(screen.getByLabelText("シークレットアクセスキー"), "the-secret");
      await userEvent.click(screen.getByRole("button", { name: "接続を確認" }));
    }

    it.each([
      { name: "今すぐ同期", api: { syncNow: refused() } },
      { name: "変更を確認", api: { pullSnapshot: refused() } },
      { name: "強制受信", api: { pullSnapshot: refused() } },
      { name: "クライアントの設定を送信", api: { pushSnapshot: refused() } },
      { name: "書き出す", api: { exportSyncSetup: refused() } },
    ])("［$name］の失敗は、そのボタンのすぐ下に出す", async ({ name, api }) => {
      japanese(buildApi(configured, nothingToDo, api));
      const button = await screen.findByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      await userEvent.click(button);
      await expectAlertRightAfter(button);
    });

    it("自動同期を切り替えられなかったことは、そのチェックのすぐ下に出す", async () => {
      japanese(buildApi(configured, nothingToDo, { setAutoSync: refused() }));
      const toggle = await screen.findByRole("checkbox", { name: "クライアントを自動で同期する" });
      await userEvent.click(toggle);
      const alert = await expectAlertRightAfter(toggle);
      expect(alert.compareDocumentPosition(screen.getByRole("button", { name: "今すぐ同期" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("接続を確認できなかったことは、［接続を確認］のすぐ下に出す", async () => {
      japanese(buildApi(unconfigured, nothingToDo, { checkSyncSetup: refused() }));
      await fillBucket();
      await expectAlertRightAfter(screen.getByRole("button", { name: "接続を確認" }));
    });

    it("設定を保存できなかったことは、［確認して保存］のすぐ下に出す", async () => {
      japanese(buildApi(unconfigured, nothingToDo, { completeSyncSetup: refused() }));
      await fillBucket();
      const save = await screen.findByRole("button", { name: "確認して保存" });
      await userEvent.click(save);
      const alert = await expectAlertRightAfter(save);
      expect(alert.compareDocumentPosition(screen.getByRole("button", { name: "接続を確認" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("過去の履歴を確認できなかったことは、その履歴の［確認］のすぐ下に出す", async () => {
      japanese(buildApi({ ...configured, direction: "pull" }, nothingToDo, { pullSnapshot: refused("sync_remote_moved") }));
      const details = (await screen.findByText("詳細・履歴")).closest("details")!;
      details.open = true;
      await userEvent.click(await screen.findByRole("button", { name: /Update config/ }));
      const review = await screen.findByRole("button", { name: "このスナップショットの復元を確認" });
      await waitFor(() => expect(review).toBeEnabled());
      await userEvent.click(review);
      // 断られたあとに状態を読み直しても、開いていた履歴はそのままで、知らせが見える。
      await expectAlertRightAfter(review);
      expect(details).toBeInTheDocument();
      expect(details.open).toBe(true);
    });

    it("［×］で消せる", async () => {
      japanese(buildApi(configured, nothingToDo, { syncNow: refused() }));
      await userEvent.click(await screen.findByRole("button", { name: "今すぐ同期" }));
      const alert = await screen.findByRole("alert");
      await userEvent.click(within(alert).getByRole("button", { name: "この通知を閉じる" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("1回だけ表示する暗号化キー", () => {
    const generatedKey = "ABCD-EFGH-JKMP-QRST-VWXY-Z012";
    const elsewhere = { pathname: "/keys", search: "" };

    // createKey は、キーがまだ無い画面で［暗号化キーを作成］を押し、表示されたキーを返す。
    async function createKey(overrides: Partial<SyncPanelApi> = {}) {
      let blocker: NavigationBlocker | null = null;
      const onNavigateLocation = vi.fn();
      const api = buildApi({ ...configured, keyConfigured: false }, nothingToDo, { setSyncKey: vi.fn().mockResolvedValue({ key: generatedKey }), ...overrides });
      render(
        <LanguageProvider initial="ja">
          <SyncPanel api={api} onNavigationBlockerChange={(next) => { blocker = next; }} onNavigateLocation={onNavigateLocation} />
        </LanguageProvider>,
      );
      const details = (await screen.findByText("同期設定を管理")).closest("details")!;
      details.open = true;
      await userEvent.click(await screen.findByRole("button", { name: "暗号化キーを作成" }));
      const shown = await screen.findByText(generatedKey);
      // leave は、ほかの画面へ移ろうとする。確かめずに移れるなら true。
      const leave = () => {
        let allowed = true;
        act(() => { allowed = blocker === null || blocker(elsewhere); });
        return allowed;
      };
      return { shown, leave, onNavigateLocation };
    }

    it("［暗号化キーをコピー］でコピーすると、離れるときに確かめない", async () => {
      const writeText = vi.spyOn(clipboard, "writeText").mockResolvedValue();
      const { leave } = await createKey();

      await userEvent.click(screen.getByRole("button", { name: "暗号化キーをコピー" }));
      expect(writeText).toHaveBeenCalledWith(generatedKey);
      await waitFor(() => expect(leave()).toBe(true));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("コピーしないまま離れようとすると確かめ、選んだとおりに残るか移る", async () => {
      const { leave, onNavigateLocation } = await createKey();

      expect(leave()).toBe(false);
      const dialog = await screen.findByRole("dialog", { name: "暗号化キーをコピーせずに移動しますか？" });
      await userEvent.click(within(dialog).getByRole("button", { name: "キャンセル" }));
      expect(onNavigateLocation).not.toHaveBeenCalled();
      expect(screen.getByText(generatedKey)).toBeInTheDocument();

      expect(leave()).toBe(false);
      await userEvent.click(await screen.findByRole("button", { name: "コピーせずに移動" }));
      expect(onNavigateLocation).toHaveBeenCalledWith("/keys");
      expect(leave()).toBe(true);
    });

    it("クリップボードへの書き込みを断られたら、まだコピーしていないものとして扱う", async () => {
      vi.spyOn(clipboard, "writeText").mockRejectedValue(new Error("clipboard_refused"));
      const { leave } = await createKey();

      await userEvent.click(screen.getByRole("button", { name: "暗号化キーをコピー" }));
      expect(await screen.findByText("ブラウザがクリップボードへの書き込みを拒否しました。")).toBeInTheDocument();
      expect(leave()).toBe(false);
    });

    it("字を選んでコピーしても、コピーしたものとして扱う", async () => {
      const { shown, leave } = await createKey();
      fireEvent.copy(shown);
      await waitFor(() => expect(leave()).toBe(true));
    });

    it("除外ルールの変更も保存していないときは、それも失われることを伝える", async () => {
      const { leave } = await createKey({ syncExclusions: vi.fn().mockResolvedValue({ document: "", usingDefaults: false, candidates: [{ path: "config", ignored: false }] }) });
      const exclusions = screen.getByText("同期するファイル").closest("details")!;
      exclusions.open = true;
      fireEvent(exclusions, new Event("toggle"));
      await userEvent.click(await screen.findByRole("checkbox", { name: "config" }));

      expect(leave()).toBe(false);
      expect(await screen.findByRole("dialog")).toHaveTextContent("保存していない除外ルールの変更も破棄されます。");
    });

    it("作り直したキーは、前のキーをコピーしていても、もう一度確かめる", async () => {
      vi.spyOn(clipboard, "writeText").mockResolvedValue();
      const setSyncKey = vi.fn().mockResolvedValueOnce({ key: generatedKey }).mockResolvedValue({ key: "NEWK-EYEY-JKMP-QRST-VWXY-Z012" });
      const syncStatus = vi.fn().mockResolvedValueOnce({ ...configured, keyConfigured: false }).mockResolvedValue(configured);
      const { leave } = await createKey({ setSyncKey, syncStatus });
      await userEvent.click(screen.getByRole("button", { name: "暗号化キーをコピー" }));
      await waitFor(() => expect(leave()).toBe(true));

      await userEvent.click(await screen.findByRole("checkbox", { name: /履歴/ }));
      await userEvent.click(screen.getByRole("button", { name: "キーを置き換える" }));
      await screen.findByText("NEWK-EYEY-JKMP-QRST-VWXY-Z012");
      expect(leave()).toBe(false);
    });

    it("キーを作ったあとに同期の状態を読み直せなくても、キーを残し、離れるときに確かめる", async () => {
      const syncStatus = vi.fn().mockResolvedValueOnce({ ...configured, keyConfigured: false }).mockRejectedValue(new Error("offline"));
      const { leave } = await createKey({ syncStatus });
      expect(await screen.findByRole("alert")).toBeInTheDocument();

      expect(screen.getByText(generatedKey)).toBeInTheDocument();
      expect(leave()).toBe(false);
      expect(await screen.findByRole("dialog", { name: "暗号化キーをコピーせずに移動しますか？" })).toBeInTheDocument();
    });

    it("キーを置き換えられなくても、まだコピーしていないキーを隠さない", async () => {
      const setSyncKey = vi.fn().mockResolvedValueOnce({ key: generatedKey }).mockRejectedValue(new ApiError("bucket_refused", 502, null));
      const syncStatus = vi.fn().mockResolvedValueOnce({ ...configured, keyConfigured: false }).mockResolvedValue(configured);
      await createKey({ setSyncKey, syncStatus });

      await userEvent.click(await screen.findByRole("checkbox", { name: /履歴/ }));
      await userEvent.click(screen.getByRole("button", { name: "キーを置き換える" }));
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByText(generatedKey)).toBeInTheDocument();
    });

    it("まだコピーしていないキーは、キーを作らずに設定を保存し直しても残り、離れるときに確かめる", async () => {
      const syncStatus = vi.fn().mockResolvedValueOnce({ ...configured, keyConfigured: false }).mockResolvedValue(configured);
      const { leave } = await createKey({
        syncStatus,
        checkSyncSetup: vi.fn().mockResolvedValue({ state: "existing", historyPresent: true, checkedAt: "2026-12-23T00:00:00Z" }),
        completeSyncSetup: vi.fn().mockResolvedValue({ status: configured }),
      });
      await userEvent.click(await screen.findByRole("button", { name: "バケット設定を編集" }));
      await userEvent.type(screen.getByLabelText("アクセスキーID"), "EXAMPLE");
      await userEvent.type(screen.getByLabelText("シークレットアクセスキー"), "example");
      await userEvent.click(screen.getByRole("button", { name: "接続を確認" }));
      await userEvent.type(await screen.findByLabelText("キー"), generatedKey);
      await userEvent.click(screen.getByRole("button", { name: "確認して保存" }));

      await waitFor(() => expect(screen.queryByRole("button", { name: "確認して保存" })).not.toBeInTheDocument());
      expect(screen.getByText(generatedKey)).toBeVisible();
      expect(leave()).toBe(false);
    });

    it("キーを作っている途中で離れようとしても確かめる", async () => {
      let blocker: NavigationBlocker | null = null;
      const setSyncKey = vi.fn(() => new Promise<{ key: string }>(() => {}));
      render(
        <LanguageProvider initial="ja">
          <SyncPanel api={buildApi({ ...configured, keyConfigured: false }, nothingToDo, { setSyncKey })} onNavigationBlockerChange={(next) => { blocker = next; }} />
        </LanguageProvider>,
      );
      (await screen.findByText("同期設定を管理")).closest("details")!.open = true;
      expect(blocker).toBeNull();
      await userEvent.click(await screen.findByRole("button", { name: "暗号化キーを作成" }));
      // 返事を待つあいだも欄は変えられる。始めたときにキーを作る操作だったことは変わらない。
      await userEvent.click(screen.getByRole("checkbox", { name: "任意のキーを設定" }));

      let allowed = true;
      act(() => { allowed = blocker === null || blocker(elsewhere); });
      expect(allowed).toBe(false);
      expect(await screen.findByRole("dialog", { name: "暗号化キーをコピーせずに移動しますか？" })).toBeInTheDocument();
    });

    it("最初の設定を保存してキーを作っている途中で離れようとしても確かめる", async () => {
      let blocker: NavigationBlocker | null = null;
      const completeSyncSetup = vi.fn(() => new Promise<never>(() => {}));
      render(
        <LanguageProvider initial="ja">
          <SyncPanel api={buildApi(unconfigured, nothingToDo, { completeSyncSetup })} onNavigationBlockerChange={(next) => { blocker = next; }} />
        </LanguageProvider>,
      );
      await userEvent.type(await screen.findByLabelText("エンドポイント"), "https://s3.example.test");
      await userEvent.type(screen.getByLabelText("バケット名"), "sshc");
      await userEvent.type(screen.getByLabelText("アクセスキーID"), "EXAMPLE");
      await userEvent.type(screen.getByLabelText("シークレットアクセスキー"), "example");
      await userEvent.click(screen.getByRole("button", { name: "接続を確認" }));
      await userEvent.click(await screen.findByRole("button", { name: "確認して保存" }));
      expect(completeSyncSetup).toHaveBeenCalled();

      let allowed = true;
      act(() => { allowed = blocker === null || blocker(elsewhere); });
      expect(allowed).toBe(false);
    });

    it("キーをブラウザの保存領域に残さない", async () => {
      vi.spyOn(clipboard, "writeText").mockResolvedValue();
      await createKey();
      await userEvent.click(screen.getByRole("button", { name: "暗号化キーをコピー" }));
      for (const storage of [window.localStorage, window.sessionStorage]) {
        expect(JSON.stringify({ ...storage })).not.toContain(generatedKey);
      }
    });
  });

  describe("自動同期の状態の行", () => {
    it.each([
      { auto: { enabled: false, phase: "idle" }, words: "停止中" },
      { auto: { enabled: true, phase: "idle" }, words: "まだ確認していません" },
      { auto: { enabled: true, phase: "running" }, words: "確認中…" },
    ] as const)("オンが$auto.enabled、状態が$auto.phaseなら「$words」と出す", async ({ auto, words }) => {
      render(<LanguageProvider initial="ja"><SyncPanel api={buildApi({ ...configured, auto }, nothingToDo)} /></LanguageProvider>);
      expect(await screen.findByText(words)).toBeInTheDocument();
    });

    it("画面を開いたままでも、裏で確認した時刻に変わる", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const syncStatus = vi.fn()
          .mockResolvedValueOnce({ ...configured, auto: { enabled: true, phase: "idle" } })
          .mockResolvedValue({ ...configured, auto: { enabled: true, phase: "idle", at: "2026-08-25T09:00:00Z" } });
        render(<LanguageProvider initial="ja"><SyncPanel api={buildApi(configured, nothingToDo, { syncStatus })} /></LanguageProvider>);
        expect(await screen.findByText("まだ確認していません")).toBeInTheDocument();

        await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });

        expect(await screen.findByText(/^最終確認：/)).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("裏の読み直しより後に切り替えた自動同期を、古い応答で戻さない", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let answerOld: (status: SyncStatus) => void = () => undefined;
        const syncStatus = vi.fn()
          .mockResolvedValueOnce(configured)
          .mockImplementation(() => new Promise<SyncStatus>((resolve) => { answerOld = resolve; }));
        const setAutoSync = vi.fn().mockResolvedValue({ ...configured, auto: { enabled: true, phase: "idle" } });
        render(<LanguageProvider initial="ja"><SyncPanel api={buildApi(configured, nothingToDo, { syncStatus, setAutoSync })} /></LanguageProvider>);
        const toggle = await screen.findByRole("checkbox", { name: "クライアントを自動で同期する" });

        await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
        act(() => toggle.click());
        await waitFor(() => expect(toggle).toBeChecked());
        await act(async () => { answerOld(configured); });

        expect(toggle).toBeChecked();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("lets a receive-only machine explicitly review and accept a diverged remote head", async () => {
    const status: SyncStatus = {
      ...configured,
      direction: "pull",
      auto: { enabled: false, phase: "blocked", detail: "remote_moved" },
    };
    const remote = {
      ...nothingToDo,
      written: ["config"],
      origin: "remote-device-2",
    };
    const pullSnapshot = vi.fn().mockResolvedValue(remote);
    const api = buildApi(status, remote, { pullSnapshot });
    render(<SyncPanel api={api} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /diverged.*last revision received/i,
    );
    expect(
      screen.queryByRole("button", { name: "Sync now" }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Review current remote" }),
    );
    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: false,
        resolve: "remote",
        acceptRemoteHead: true,
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Receive current remote" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/remote-device-2/)).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Receive this remote" }),
    );
    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: true,
        resolve: "remote",
        expected: expect.objectContaining({ remoteRevision: historyRevision }),
        acceptRemoteHead: true,
      }),
    );
  });

  it("previews the current remote before an explicit force receive", async () => {
    const remote = {
      ...nothingToDo,
      written: ["config"],
      origin: "remote-device-2",
    };
    const pullSnapshot = vi.fn().mockResolvedValue(remote);
    const api = buildApi(configured, remote, { pullSnapshot });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Force receive" }),
    );

    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: false,
        resolve: "remote",
        acceptRemoteHead: true,
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Receive current remote" }),
    ).toBeInTheDocument();
    expect(screen.getByText("config")).toBeInTheDocument();
  });

  it("keeps the specific receive-only recovery state", async () => {
    const status: SyncStatus = {
      ...configured,
      direction: "pull",
      auto: { enabled: false, phase: "blocked", detail: "remote_moved" },
    };
    const syncStatus = vi.fn().mockResolvedValue(status);
    const api = buildApi(status, nothingToDo, {
      syncStatus,
      pullSnapshot: vi
        .fn()
        .mockRejectedValue(new ApiError("sync_remote_moved", 409, null)),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Review current remote" }),
    );

    await waitFor(() => expect(syncStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /diverged.*last revision received/i,
    );
  });

  it("offers no apply on a machine set to send only, but still shows what would change", async () => {
    const api = buildApi(
      { ...configured, direction: "push" },
      {
        ...nothingToDo,
        applied: false,
        conflicts: [],
        written: ["config"],
        removed: [],
      },
    );
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );

    expect(await screen.findByText("config")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply the snapshot" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Push the client's settings" }),
    ).toBeEnabled();
  });

  it("names the local file whose name other machines cannot use", async () => {
    const api = buildApi(configured, nothingToDo, {
      pushSnapshot: vi.fn().mockRejectedValue(
        new ApiError("sync_local_path_unportable", 409, {
          code: "sync_local_path_unportable",
          message: "request rejected",
          path: "connections/aux.conf",
        }),
      ),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Push the client's settings" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "~/.ssh/connections/aux.conf has a name other machines cannot use",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/snapshot/i);
  });

  describe("when a local file keeps the next push from being read", () => {
    const refused = new ApiError("sync_local_file_too_large", 409, {
      code: "sync_local_file_too_large",
      message: "request rejected",
      path: "backups/connections.tar",
    });
    const readable = {
      message: "Update config",
      added: 0,
      modified: 1,
      removed: 0,
      paths: { added: [], modified: ["config"], removed: [] },
    };

    it("names the file by the push button, and lets it push once the file is excluded", async () => {
      const syncPushDraft = vi.fn().mockRejectedValueOnce(refused).mockResolvedValue(readable);
      render(<SyncPanel api={buildApi(configured, nothingToDo, { syncPushDraft })} />);

      expect(await screen.findByRole("alert")).toHaveTextContent("~/.ssh/backups/connections.tar is larger than 1 MiB");
      const push = screen.getByRole("button", { name: "Push the client's settings" });
      expect(push).toBeDisabled();

      await userEvent.click(screen.getByText("Files to sync"));
      await userEvent.click(await screen.findByRole("checkbox", { name: "config" }));
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(push).toBeEnabled());
      expect(screen.queryByText(/is larger than 1 MiB/)).toBeNull();
    });

    it("names the file once, in the overview, when automatic sync failed for the same reason", async () => {
      const autoFailed: SyncStatus = { ...configured, auto: { enabled: true, phase: "failed", detail: refused.code } };
      render(<SyncPanel api={buildApi(autoFailed, nothingToDo, { syncPushDraft: vi.fn().mockRejectedValue(refused) })} />);

      const overview = await screen.findByRole("region", { name: "Sync" });
      expect(await within(overview).findByText(/~\/\.ssh\/backups\/connections\.tar is larger than 1 MiB/)).toBeInTheDocument();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("keeps the same notice while the polling fails for the same reason", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        const syncPushDraft = vi.fn().mockRejectedValue(refused);
        render(<SyncPanel api={buildApi(configured, nothingToDo, { syncPushDraft })} />);
        const notice = await screen.findByRole("alert");

        await act(async () => {
          await vi.advanceTimersByTimeAsync(30_000);
        });

        expect(syncPushDraft).toHaveBeenCalledTimes(2);
        expect(screen.getByRole("alert")).toBe(notice);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("別のマシンが先に送信していて止まったときの、次に押すボタンの案内", () => {
    function remoteMovedApi(status: SyncStatus, operation: "pushSnapshot" | "pullSnapshot") {
      return buildApi(status, nothingToDo, { [operation]: vi.fn().mockRejectedValue(new ApiError("sync_remote_moved", 409, null)) });
    }

    it("送受信のマシンの送信では、変更を確認して受信するか、強制送信する", async () => {
      render(<LanguageProvider initial="ja"><SyncPanel api={remoteMovedApi(configured, "pushSnapshot")} /></LanguageProvider>);
      await userEvent.click(await screen.findByRole("button", { name: "クライアントの設定を送信" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("［変更を確認］で受信してからやり直すか、［強制送信］で");
      expect(screen.getByRole("button", { name: "変更を確認" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "強制送信" })).toBeEnabled();
    });

    it("送信のみのマシンでは、受信を案内せず、強制送信か方向の変更を案内する", async () => {
      render(<LanguageProvider initial="ja"><SyncPanel api={remoteMovedApi({ ...configured, direction: "push" }, "pushSnapshot")} /></LanguageProvider>);
      await userEvent.click(await screen.findByRole("button", { name: "クライアントの設定を送信" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/［強制送信］.*［方向を変更］/);
      expect(screen.getByRole("alert")).not.toHaveTextContent("［変更を確認］");
      expect(screen.getByRole("button", { name: "方向を変更" })).toBeEnabled();
    });

    // 履歴が分岐していると、［変更を確認］そのものが断られる。もう一度［変更を確認］を押すよう案内すると、先へ進めない。
    it("［変更を確認］が断られたら、強制受信か強制送信を案内する", async () => {
      render(<LanguageProvider initial="ja"><SyncPanel api={remoteMovedApi(configured, "pullSnapshot")} /></LanguageProvider>);
      await userEvent.click(await screen.findByRole("button", { name: "変更を確認" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/［強制受信］.*［強制送信］/);
      expect(screen.getByRole("alert")).not.toHaveTextContent("［変更を確認］");
    });

    // 自動同期がオフのときは、止まった状態を状態の行が言わない。断られた理由をここで言わないと、押しても何も起きない。
    it("受信のみのマシンで変更の確認が断られたら、強制受信を案内する", async () => {
      render(<LanguageProvider initial="ja"><SyncPanel api={remoteMovedApi({ ...configured, direction: "pull" }, "pullSnapshot")} /></LanguageProvider>);
      await userEvent.click(await screen.findByRole("button", { name: "変更を確認" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("［強制受信］");
      expect(screen.getByRole("alert")).not.toHaveTextContent("［強制送信］");
      expect(screen.getByRole("button", { name: "強制受信" })).toBeEnabled();
    });

    it("自動同期が止まったときも、方向に合うボタンを案内する", async () => {
      const blocked = { enabled: true, phase: "blocked", detail: "remote_moved" } as const;
      const both = render(<LanguageProvider initial="ja"><SyncPanel api={buildApi({ ...configured, auto: blocked }, nothingToDo)} /></LanguageProvider>);
      expect(await screen.findByRole("alert")).toHaveTextContent(/［現在のリモートを確認］.*［強制送信］/);
      both.unmount();
      render(<LanguageProvider initial="ja"><SyncPanel api={buildApi({ ...configured, direction: "push", auto: blocked }, nothingToDo)} /></LanguageProvider>);
      expect(await screen.findByRole("alert")).toHaveTextContent(/［強制送信］.*［方向を変更］/);
    });
  });

  it("reports a refused push instead of claiming success", async () => {
    const api = buildApi(configured, nothingToDo, {
      pushSnapshot: vi.fn().mockRejectedValue(new Error("sync_remote_moved")),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Push the client's settings" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /could not be uploaded/i,
    );
  });
  it("asks for the master password rather than showing an empty bucket form", async () => {
    const api = buildApi({ ...unconfigured, locked: true }, nothingToDo);
    render(<SyncPanel api={api} />);

    expect(await screen.findByLabelText("Master password")).toBeInTheDocument();
    expect(screen.queryByLabelText("Access key ID")).not.toBeInTheDocument();
    expect(
      screen.getByText(/encrypted with the master password/i),
    ).toBeInTheDocument();
  });

  it("opens the vault in place and reads the settings back", async () => {
    const syncStatus = vi
      .fn()
      .mockResolvedValueOnce({ ...unconfigured, locked: true })
      .mockResolvedValue(configured);
    const api = buildApi(unconfigured, nothingToDo, {
      syncStatus,
      unlockVault: vi.fn().mockResolvedValue(vaultStatus()),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Master password"),
      "the master password",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Unlock" }),
    );

    await waitFor(() =>
      expect(api.unlockVault).toHaveBeenCalledWith("the master password"),
    );
    expect(
      await screen.findByText("https://acc.r2.cloudflarestorage.com/sshc"),
    ).toBeInTheDocument();
  });

  it("unlocks the vault on Enter in the master password field", async () => {
    const api = buildApi({ ...unconfigured, locked: true }, nothingToDo, {
      unlockVault: vi.fn().mockResolvedValue(vaultStatus()),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(await screen.findByLabelText("Master password"), "the master password{Enter}");

    await waitFor(() =>
      expect(api.unlockVault).toHaveBeenCalledWith("the master password"),
    );
  });

  it("points at the key, not the master password, when the snapshot does not open", async () => {
    const api = buildApi(configured, nothingToDo, {
      pushSnapshot: vi
        .fn()
        .mockRejectedValue(new ApiError("wrong_passphrase", 403, null)),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Push the client's settings" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /saved key cannot decrypt/i,
    );
  });

  it("shows a generated key once and never asks for it again", async () => {
    const setSyncKey = vi
      .fn()
      .mockResolvedValue({ key: "AB12-CD34-EF56-GH78-JK90-MN12" });
    const syncStatus = vi
      .fn()
      .mockResolvedValueOnce({ ...configured, keyConfigured: false })
      .mockResolvedValue(configured);
    const api = buildApi(configured, nothingToDo, { setSyncKey, syncStatus });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Create a key" }),
    );

    await waitFor(() => expect(setSyncKey).toHaveBeenCalledWith(undefined));
    expect(
      await screen.findByText("AB12-CD34-EF56-GH78-JK90-MN12"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Key")).not.toBeInTheDocument();
  });

  it("takes a key the person chose without echoing it back", async () => {
    const setSyncKey = vi
      .fn()
      .mockResolvedValue({ key: "a key chosen by hand" });
    const api = buildApi({ ...configured, keyConfigured: false }, nothingToDo, {
      setSyncKey,
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByLabelText("Choose the key myself"),
    );
    await userEvent.type(screen.getByLabelText("Key"), "a key chosen by hand");
    await userEvent.click(
      await screen.findByRole("button", { name: "Create a key" }),
    );

    await waitFor(() =>
      expect(setSyncKey).toHaveBeenCalledWith("a key chosen by hand"),
    );
    expect(screen.queryByText("a key chosen by hand")).not.toBeInTheDocument();
  });

  it("tells the user to replace the key again, with the same key if they chose it, after an interrupted replacement", async () => {
    const setSyncKey = vi
      .fn()
      .mockRejectedValue(new ApiError("sync_key_recovery_required", 409, null));
    const api = buildApi(configured, nothingToDo, {
      setSyncKey,
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByLabelText("Choose the key myself"),
    );
    await userEvent.type(
      screen.getByLabelText("Key"),
      "the same new synchronization key",
    );
    const replace = screen.getByRole("button", { name: "Replace the key" });
    expect(replace).toBeDisabled();
    await userEvent.click(
      screen.getByLabelText(/anyone who knows the previous key can still decrypt them/i),
    );
    await userEvent.click(replace);

    await waitFor(() =>
      expect(setSyncKey).toHaveBeenCalledWith(
        "the same new synchronization key",
        true,
      ),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Replace the key in Manage sync settings again.*If you chose the key yourself, enter the same key/i,
    );
  });

  it("offers no push or pull until a key exists", async () => {
    const api = buildApi({ ...configured, keyConfigured: false }, nothingToDo);
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByRole("button", { name: "Push the client's settings" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Check for changes" }),
    ).toBeDisabled();
  });

  it("says nothing was saved when the bucket did not answer", async () => {
    const api = buildApi(unconfigured, nothingToDo, {
      checkSyncSetup: vi
        .fn()
        .mockRejectedValue(new ApiError("bucket_refused", 502, null)),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://acc.r2.cloudflarestorage.com",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Nothing was saved/i,
    );
  });

  it("explains an object store authentication failure specifically", async () => {
    const api = buildApi(unconfigured, nothingToDo, {
      checkSyncSetup: vi
        .fn()
        .mockRejectedValue(
          new ApiError("bucket_authentication_failed", 502, null),
        ),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://acc.r2.cloudflarestorage.com",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "bad-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/could not authenticate/i);
    // The code stays closed under the cause: it is for a report, not for reading first.
    expect(within(alert).getByText("bucket_authentication_failed").closest("details")).not.toHaveAttribute("open");
  });

  it("shows a specific network cause and a stable diagnostic code", async () => {
    const api = buildApi(unconfigured, nothingToDo, {
      checkSyncSetup: vi
        .fn()
        .mockRejectedValue(new ApiError("bucket_dns_failed", 502, null)),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://misspelled.invalid",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/hostname could not be resolved/i);
    expect(alert).toHaveTextContent("bucket_dns_failed");
  });

  it("keeps the automatic cycle failure cause visible after the request returns", async () => {
    const api = buildApi(
      {
        ...configured,
        auto: {
          enabled: true,
          phase: "failed",
          detail: "bucket_dns_failed",
        },
      },
      nothingToDo,
    );
    render(<SyncPanel api={api} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/hostname could not be resolved/i);
    expect(alert).toHaveTextContent("bucket_dns_failed");
  });

  it("explains an endpoint that carries a path instead of just refusing it", async () => {
    const api = buildApi(unconfigured, nothingToDo, {
      checkSyncSetup: vi
        .fn()
        .mockRejectedValue(
          new ApiError("endpoint_must_have_no_path", 400, null),
        ),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "https://acc.r2.cloudflarestorage.com/sshc",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no bucket name and no path/i,
    );
  });

  it("explains that the endpoint needs HTTPS instead of just refusing it", async () => {
    const api = buildApi(unconfigured, nothingToDo, {
      checkSyncSetup: vi
        .fn()
        .mockRejectedValue(new ApiError("endpoint_must_be_https", 400, null)),
    });
    render(<SyncPanel api={api} />);

    await userEvent.type(
      await screen.findByLabelText("Endpoint"),
      "http://acc.r2.cloudflarestorage.com",
    );
    await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
    await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
    await userEvent.type(
      screen.getByLabelText("Secret access key"),
      "the-secret",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Check connection" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/starts with https:\/\//i);
    expect(alert).toHaveTextContent("endpoint_must_be_https");
  });
  it("will not apply a pull that removes files until it is told to go ahead", async () => {
    const removing = {
      applied: false,
      summary: {
        createdAt: "2026-08-12T01:30:00Z",
        fileCount: 2,
        sourceBytes: 10,
        snapshotBytes: 20,
      },
      downloadedBytes: 20,
      completedAt: "2026-08-12T01:31:00Z",
      remoteETag: '"generation-1"',
      remoteRevision: historyRevision,
      conflicts: [],
      written: [],
      added: [],
      removed: ["~/.ssh/connections/old.conf"],
    };
    const api = buildApi(configured, removing);
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );
    const apply = await screen.findByRole("button", {
      name: "Apply the snapshot",
    });
    expect(apply).toBeDisabled();

    await userEvent.click(
      screen.getByRole("checkbox", { name: /overwrite files in ~\/.ssh/i }),
    );
    expect(apply).toBeEnabled();
  });

  it("applies a pull that only writes without asking again", async () => {
    const api = buildApi(configured, {
      applied: false,
      summary: {
        createdAt: "2026-08-12T01:30:00Z",
        fileCount: 2,
        sourceBytes: 10,
        snapshotBytes: 20,
      },
      downloadedBytes: 20,
      completedAt: "2026-08-12T01:31:00Z",
      remoteETag: '"generation-1"',
      remoteRevision: historyRevision,
      conflicts: [],
      written: ["~/.ssh/config"],
      added: [],
      removed: [],
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );
    expect(
      await screen.findByRole("button", { name: "Apply the snapshot" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("checkbox", { name: /overwrite files/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a failed apply once, inside the pull preview, and keeps the preview open", async () => {
    const writesConfig: PullResponse = { ...nothingToDo, written: ["~/.ssh/config"] };
    const api = buildApi(configured, writesConfig, {
      pullSnapshot: vi.fn().mockImplementation(({ apply }: { apply: boolean }) =>
        apply ? Promise.reject(new Error("sync_test_failure")) : Promise.resolve(writesConfig)),
    });
    render(<SyncPanel api={api} />);

    await userEvent.click(await screen.findByRole("button", { name: "Check for changes" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Apply the snapshot" }));

    expect(await within(dialog).findByText("The snapshot could not be applied.")).toBeInTheDocument();
    expect(screen.getAllByText("The snapshot could not be applied.")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("says what the loop is waiting for instead of only that it stopped", async () => {
    const api = buildApi(
      {
        ...configured,
        auto: {
          enabled: true,
          phase: "blocked",
          detail: "removals",
          at: "2026-08-18T00:00:00Z",
        },
      },
      nothingToDo,
    );
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByText(/would remove files from the client/i),
    ).toBeInTheDocument();
  });

  it("explains that send-only auto sync stopped before uploading a moved remote", async () => {
    const api = buildApi(
      {
        ...configured,
        direction: "push",
        auto: {
          enabled: true,
          phase: "blocked",
          detail: "remote_moved",
          at: "2026-08-25T09:00:00Z",
        },
      },
      nothingToDo,
    );
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByText(
        /stopped before uploading because another machine changed/i,
      ),
    ).toBeInTheDocument();
  });

  it("explains that an acknowledged live snapshot was deleted", async () => {
    const api = buildApi(
      {
        ...configured,
        auto: {
          enabled: true,
          phase: "blocked",
          detail: "remote_deleted",
          at: "2026-08-25T09:00:00Z",
        },
      },
      nothingToDo,
    );
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByText(/live snapshot was deleted from the bucket/i),
    ).toBeInTheDocument();
  });

  it("turns the loop on and keeps what the server answered", async () => {
    const setAutoSync = vi.fn().mockResolvedValue({
      ...configured,
      auto: { enabled: true, phase: "idle" },
    });
    const api = buildApi(configured, nothingToDo, { setAutoSync });
    render(<SyncPanel api={api} />);

    expect(
      await screen.findByText(/checks the remote once a minute/i),
    ).toHaveTextContent(/five seconds pass without another change/i);

    await userEvent.click(
      await screen.findByRole("checkbox", {
        name: /Keep the client in sync/i,
      }),
    );

    await waitFor(() => expect(setAutoSync).toHaveBeenCalledWith(true));
    expect(
      await screen.findByRole("checkbox", {
        name: /Keep the client in sync/i,
      }),
    ).toBeChecked();
  });

  it("offers a manual cycle while the loop is off", async () => {
    const syncNow = vi.fn().mockResolvedValue(configured);
    const api = buildApi(configured, nothingToDo, { syncNow });
    render(<SyncPanel api={api} />);

    const button = await screen.findByRole("button", { name: "Sync now" });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() => expect(syncNow).toHaveBeenCalledOnce());
  });

  describe("the commit message after a cycle", () => {
    const threeChanges = {
      message: "3 changes (+1 ~1 -1): config, known_hosts, and 1 more",
      added: 1,
      modified: 1,
      removed: 1,
      paths: { added: ["config"], modified: ["known_hosts"], removed: ["id_old"] },
    };
    const noChanges = {
      message: "Record current workspace",
      added: 0,
      modified: 0,
      removed: 0,
      paths: { added: [], modified: [], removed: [] },
    };

    it("follows the new draft once Sync now has sent the changes", async () => {
      const api = buildApi(configured, nothingToDo, {
        syncNow: vi.fn().mockResolvedValue(configured),
        syncPushDraft: vi.fn().mockResolvedValueOnce(threeChanges).mockResolvedValue(noChanges),
      });
      render(<SyncPanel api={api} />);
      const message = await screen.findByLabelText("Commit message");
      await waitFor(() => expect(message).toHaveValue(threeChanges.message));

      await userEvent.click(screen.getByRole("button", { name: "Sync now" }));

      await waitFor(() => expect(message).toHaveValue(noChanges.message));
      expect(screen.getByText("There are no local changes to push.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Push the client's settings" })).toBeDisabled();
    });

    it("keeps a message typed by hand, because Sync now did not send it", async () => {
      const api = buildApi(configured, nothingToDo, {
        syncNow: vi.fn().mockResolvedValue(configured),
        syncPushDraft: vi.fn().mockResolvedValueOnce(threeChanges).mockResolvedValue(noChanges),
      });
      render(<SyncPanel api={api} />);
      const message = await screen.findByLabelText("Commit message");
      await waitFor(() => expect(message).toHaveValue(threeChanges.message));
      await userEvent.clear(message);
      await userEvent.type(message, "Rotate the deploy key");

      await userEvent.click(screen.getByRole("button", { name: "Sync now" }));

      expect(await screen.findByText("There are no local changes to push.")).toBeInTheDocument();
      expect(message).toHaveValue("Rotate the deploy key");
    });

    it("does not read a draft after a cycle on a machine set to receive only", async () => {
      const receiveOnly: SyncStatus = { ...configured, direction: "pull" };
      const syncNow = vi.fn().mockResolvedValue(receiveOnly);
      const api = buildApi(receiveOnly, nothingToDo, { syncNow });
      render(<SyncPanel api={api} />);

      await userEvent.click(await screen.findByRole("button", { name: "Receive now" }));

      await waitFor(() => expect(syncNow).toHaveBeenCalledOnce());
      expect(api.syncPushDraft).not.toHaveBeenCalled();
    });

    it("follows the new draft when the polling finds that automatic sync sent the changes", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        const api = buildApi(configured, nothingToDo, {
          syncPushDraft: vi.fn().mockResolvedValueOnce(threeChanges).mockResolvedValue(noChanges),
        });
        render(<SyncPanel api={api} />);
        const message = await screen.findByLabelText("Commit message");
        await waitFor(() => expect(message).toHaveValue(threeChanges.message));

        await act(async () => {
          await vi.advanceTimersByTimeAsync(30_000);
        });

        await waitFor(() => expect(message).toHaveValue(noChanges.message));
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("shows only the pressed sync button as working while the cycle runs", async () => {
    let answer: () => void = () => undefined;
    const syncNow = vi.fn(() => new Promise<SyncStatus>((resolve) => {
      answer = () => resolve(configured);
    }));
    const api = buildApi(configured, nothingToDo, { syncNow });
    render(<SyncPanel api={api} />);

    const button = await screen.findByRole("button", { name: "Sync now" });
    await userEvent.click(button);

    expect(button).toHaveAttribute("aria-busy", "true");
    const review = screen.getByRole("button", { name: "Check for changes" });
    expect(review).toBeDisabled();
    expect(review).not.toHaveAttribute("aria-busy");
    answer();
    await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
    expect(syncNow).toHaveBeenCalledOnce();
  });

  it("offers both sides of a conflict and previews the choice before applying it", async () => {
    const conflicted = {
      applied: false,
      summary: {
        createdAt: "2026-08-12T01:30:00Z",
        fileCount: 1,
        sourceBytes: 10,
        snapshotBytes: 20,
      },
      downloadedBytes: 20,
      completedAt: "2026-08-12T01:31:00Z",
      remoteETag: '"generation-1"',
      remoteRevision: historyRevision,
      conflicts: [{ path: "config", changedHere: true, changedThere: true }],
      written: [],
      added: [],
      removed: [],
    };
    const resolved = { ...conflicted, conflicts: [], written: ["config"] };
    const pullSnapshot = vi
      .fn()
      .mockResolvedValueOnce(conflicted)
      .mockResolvedValue(resolved);
    const api = buildApi(configured, conflicted, { pullSnapshot });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Use the other machine's version",
      }),
    );

    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({ apply: false, resolve: "remote" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Apply the snapshot" }),
    );
    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: true,
        resolve: "remote",
        expected: resolved,
      }),
    );
  });

  it("can acknowledge a local conflict choice even when it writes no files", async () => {
    const conflicted = {
      ...nothingToDo,
      conflicts: [{ path: "config", changedHere: true, changedThere: true }],
    };
    const keepLocal = { ...conflicted, conflicts: [] };
    const pullSnapshot = vi
      .fn()
      .mockResolvedValueOnce(conflicted)
      .mockResolvedValue(keepLocal);
    const api = buildApi(configured, conflicted, { pullSnapshot });
    render(<SyncPanel api={api} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Check for changes" }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Keep the client's version",
      }),
    );

    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({ apply: false, resolve: "local" }),
    );
    const apply = await screen.findByRole("button", {
      name: "Apply the snapshot",
    });
    expect(apply).toBeEnabled();
    await userEvent.click(apply);
    await waitFor(() =>
      expect(pullSnapshot).toHaveBeenLastCalledWith({
        apply: true,
        resolve: "local",
        expected: keepLocal,
      }),
    );
  });
});

it("同期の設定を入力中にロックすると、消えることを伝え、保存したあとは伝えない", async () => {
  render(<SyncPanel api={buildApi(unconfigured, nothingToDo)} />);
  await userEvent.type(await screen.findByLabelText("Endpoint"), "https://acc.r2.cloudflarestorage.com");
  expect(holdDraftsForLock()).toBe("changes");

  await userEvent.type(screen.getByLabelText("Bucket name"), "sshc");
  await userEvent.type(screen.getByLabelText("Access key ID"), "AKID");
  await userEvent.type(screen.getByLabelText("Secret access key"), "the-secret");
  await userEvent.click(await screen.findByRole("button", { name: "Check connection" }));
  await userEvent.click(await screen.findByRole("button", { name: "Verify and save" }));

  await waitFor(() => expect(holdDraftsForLock()).toBe("nothing"));
});
