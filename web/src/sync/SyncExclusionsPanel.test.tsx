import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { SyncExclusionsPanel } from "./SyncExclusionsPanel";
import type { SyncApi, SyncExclusions } from "../api/sync";

function renderPanel(api: Partial<SyncApi>) {
  const panel = (lastSyncedAt?: string) => (
    <LanguageProvider initial="ja">
      <SyncExclusionsPanel api={api as SyncApi} lastSyncedAt={lastSyncedAt} />
    </LanguageProvider>
  );
  const { rerender } = render(panel());
  return { syncedAt: (lastSyncedAt: string) => rerender(panel(lastSyncedAt)) };
}

// 別のマシンが id_mirage を除外した .sshcignore を受信する前と後。
const beforeReceiving: SyncExclusions = {
  document: "*.tmp\n",
  usingDefaults: false,
  candidates: [{ path: "id_mirage", ignored: false }, { path: "notes.txt", ignored: false }],
};
const afterReceiving: SyncExclusions = {
  document: "*.tmp\n/id_mirage\n",
  usingDefaults: false,
  candidates: [{ path: "id_mirage", ignored: true }, { path: "notes.txt", ignored: false }],
};

describe("SyncExclusionsPanel", () => {
  it("loads on demand and saves exact path selections as shared rules", async () => {
    const api = {
      syncExclusions: vi.fn().mockResolvedValue({
        document: "*.tmp\nauthorized_keys\nknown_hosts\nknown_hosts.old\n",
        usingDefaults: true,
        candidates: [
          { path: "config", ignored: false },
          { path: "cache/session.tmp", ignored: true },
          { path: "authorized_keys", ignored: true },
          { path: "known_hosts", ignored: true },
          { path: "known_hosts.old", ignored: true },
        ],
      }),
      saveSyncExclusions: vi.fn().mockImplementation(async (document: string) => ({
        document,
        usingDefaults: false,
        candidates: [
          { path: "config", ignored: true },
          { path: "cache/session.tmp", ignored: true },
          { path: "authorized_keys", ignored: true },
          { path: "known_hosts", ignored: true },
          { path: "known_hosts.old", ignored: true },
        ],
      })),
    };
    renderPanel(api);

    expect(api.syncExclusions).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("同期するファイル"));
    expect(await screen.findByText("config")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "ファイル名・パスを検索" })).toBeInTheDocument();
    for (const name of ["authorized_keys", "known_hosts", "known_hosts.old"]) {
      expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
    }
    expect(screen.queryByText(/接続設定または鍵が除外されています/)).not.toBeInTheDocument();
    const config = screen.getByRole("checkbox", { name: "config" });
    expect(config).toBeChecked();
    await userEvent.click(config);
    expect(screen.getByText(/接続設定または鍵が除外されています/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(api.saveSyncExclusions).toHaveBeenCalledWith("*.tmp\nauthorized_keys\nknown_hosts\nknown_hosts.old\n/config\n"),
    );
  });

  it("puts the saved rules back when the changes are discarded", async () => {
    const api = {
      syncExclusions: vi.fn().mockResolvedValue({ document: "", usingDefaults: false, candidates: [{ path: "known_hosts", ignored: false }] }),
      saveSyncExclusions: vi.fn(),
    };
    renderPanel(api);
    await userEvent.click(screen.getByText("同期するファイル"));
    const file = await screen.findByRole("checkbox", { name: "known_hosts" });
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    await userEvent.click(file);
    await userEvent.click(screen.getByRole("button", { name: "変更を破棄" }));
    expect(file).toBeChecked();
    expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
    expect(api.saveSyncExclusions).not.toHaveBeenCalled();
  });

  it("saves nothing over rules received after they were shown, and shows them once the changes are discarded", async () => {
    const api = {
      syncExclusions: vi.fn().mockResolvedValueOnce(beforeReceiving).mockResolvedValue(afterReceiving),
      saveSyncExclusions: vi.fn(),
    };
    renderPanel(api);
    await userEvent.click(screen.getByText("同期するファイル"));
    await userEvent.click(await screen.findByRole("checkbox", { name: "notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await screen.findByText(/表示したあとに除外ルールが変更されたため、保存していません。/)).toBeInTheDocument();
    expect(api.saveSyncExclusions).not.toHaveBeenCalled();
    // 入力した変更は、破棄するまで残る。
    expect(screen.getByRole("checkbox", { name: "notes.txt" })).not.toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "変更を破棄" }));
    expect(screen.getByRole("checkbox", { name: "id_mirage" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "notes.txt" })).toBeChecked();
  });

  it("reads the rules again when it is opened again", async () => {
    const api = { syncExclusions: vi.fn().mockResolvedValueOnce(beforeReceiving).mockResolvedValue(afterReceiving) };
    renderPanel(api);
    const heading = screen.getByText("同期するファイル");
    await userEvent.click(heading);
    expect(await screen.findByRole("checkbox", { name: "id_mirage" })).toBeChecked();

    await userEvent.click(heading);
    await userEvent.click(heading);

    await waitFor(() => expect(screen.getByRole("checkbox", { name: "id_mirage" })).not.toBeChecked());
  });

  it("shows the received rules after a sync while nothing is being changed", async () => {
    const api = { syncExclusions: vi.fn().mockResolvedValueOnce(beforeReceiving).mockResolvedValue(afterReceiving) };
    const { syncedAt } = renderPanel(api);
    await userEvent.click(screen.getByText("同期するファイル"));
    expect(await screen.findByRole("checkbox", { name: "id_mirage" })).toBeChecked();

    syncedAt("2026-08-25T02:00:00Z");

    await waitFor(() => expect(screen.getByRole("checkbox", { name: "id_mirage" })).not.toBeChecked());
  });

  it("keeps the changes being made when a sync finishes", async () => {
    const api = { syncExclusions: vi.fn().mockResolvedValueOnce(beforeReceiving).mockResolvedValue(afterReceiving) };
    const { syncedAt } = renderPanel(api);
    await userEvent.click(screen.getByText("同期するファイル"));
    const notes = await screen.findByRole("checkbox", { name: "notes.txt" });
    await userEvent.click(notes);

    syncedAt("2026-08-25T02:00:00Z");

    expect(api.syncExclusions).toHaveBeenCalledOnce();
    expect(notes).not.toBeChecked();
  });

  it("warns before excluding connection material", async () => {
    const api = {
      syncExclusions: vi.fn().mockResolvedValue({
        document: "keys/**\n",
        usingDefaults: false,
        candidates: [{ path: "keys/work/id_ed25519", ignored: true }],
      }),
      saveSyncExclusions: vi.fn(),
    };
    renderPanel(api);
    await userEvent.click(screen.getByText("同期するファイル"));
    expect(
      await screen.findByText(/接続設定または鍵が除外されています/),
    ).toBeInTheDocument();
  });
});
