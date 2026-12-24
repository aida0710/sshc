import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SFTPCompareDialog } from "./SFTPCompareDialog";
import { ApiError } from "../api/client";
import { sftpApi, type DirectoryComparison, type RemoteEntry } from "./api";
import { sftpTransferManager } from "./transferManager";
import { localHostAlias } from "./localHost";
import { maxTransferJobs } from "./transferSelectionLimit";

vi.mock("./api", () => ({ sftpApi: { compareDirectories: vi.fn(), mkdir: vi.fn() } }));
vi.mock("./transferManager", () => ({ sftpTransferManager: { addRemoteTransfers: vi.fn() } }));

const readme = {
  name: "readme.md",
  path: "/srv/docs/readme.md",
  type: "file",
  size: 12,
  mode: "0644",
  modifiedAt: "2026-09-30T00:00:00Z",
  revision: "r1",
} as const;

it("names each difference checkbox after the path it selects", async () => {
  const comparison: DirectoryComparison = {
    leftPath: "/srv",
    rightPath: "/srv",
    entries: [{ relativePath: "docs/readme.md", status: "left_only", left: readme }],
  };
  vi.mocked(sftpApi.compareDirectories).mockResolvedValue(comparison);

  render(<SFTPCompareDialog left={{ alias: "web", path: "/srv" }} right={{ alias: "db", path: "/srv" }} onDismiss={() => undefined} />);

  expect(await screen.findByRole("checkbox", { name: "Select docs/readme.md" })).toBeChecked();
});

it("shows local and remote differences without offering copy or synchronization", async () => {
  vi.mocked(sftpApi.compareDirectories).mockResolvedValue({
    leftPath: "C:/Users/alice/Documents",
    rightPath: "/srv",
    entries: [{ relativePath: "docs/readme.md", status: "left_only", left: readme }],
  });
  render(<SFTPCompareDialog left={{ alias: localHostAlias, path: "C:/Users/alice/Documents" }} right={{ alias: "edge", path: "/srv" }} onDismiss={() => undefined} />);

  expect(await screen.findByText("docs/readme.md")).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "Local" })).toBeVisible();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Copy/ })).not.toBeInTheDocument();
  expect(sftpApi.compareDirectories).toHaveBeenCalledWith({ left: { alias: localHostAlias, path: "C:/Users/alice/Documents" }, right: { alias: "edge", path: "/srv" }, mode: "metadata", signal: expect.any(AbortSignal) });
  expect(sftpTransferManager.addRemoteTransfers).not.toHaveBeenCalled();
});

it("does not report no differences when a local comparison fails", async () => {
  vi.mocked(sftpApi.compareDirectories).mockRejectedValue(new Error("comparison unavailable"));
  render(<SFTPCompareDialog left={{ alias: localHostAlias, path: "/missing" }} right={{ alias: "edge", path: "/srv" }} onDismiss={() => undefined} />);

  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("The two directories have matching metadata.")).not.toBeInTheDocument();
});

it("compares SHA256 after switching mode and aborts the retired metadata request", async () => {
  let finishMetadata!: (comparison: DirectoryComparison) => void;
  vi.mocked(sftpApi.compareDirectories)
    .mockImplementationOnce(() => new Promise((resolve) => { finishMetadata = resolve; }))
    .mockResolvedValueOnce({ leftPath: "/srv", rightPath: "/srv", mode: "content", bytesRead: 24, truncated: false, entries: [{ relativePath: "docs/readme.md", status: "different", left: readme, right: readme }] });
  const rendered = render(<SFTPCompareDialog left={{ alias: "web", path: "/srv" }} right={{ alias: "db", path: "/srv" }} onDismiss={() => undefined} />);
  const first = vi.mocked(sftpApi.compareDirectories).mock.calls.at(-1)?.[0];
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Compare mode" }), "content");
  expect(first?.signal?.aborted).toBe(true);
  expect(await screen.findByText("docs/readme.md")).toBeVisible();
  expect(sftpApi.compareDirectories).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "content" }));
  await act(async () => finishMetadata({ leftPath: "/srv", rightPath: "/srv", entries: [] }));
  expect(screen.getByText("docs/readme.md")).toBeVisible();
  const active = vi.mocked(sftpApi.compareDirectories).mock.calls.at(-1)?.[0];
  rendered.unmount();
  expect(active?.signal?.aborted).toBe(true);
});

it("shows over-budget contents as unverified and excludes them from selected copies", async () => {
  vi.mocked(sftpApi.compareDirectories).mockResolvedValue({ leftPath: "/srv", rightPath: "/srv", entries: [{ relativePath: "docs/readme.md", status: "unverified", omission: "byte_limit", left: readme, right: readme }], mode: "content", bytesRead: 0, truncated: true });
  render(<SFTPCompareDialog left={{ alias: "web", path: "/srv" }} right={{ alias: "db", path: "/srv" }} onDismiss={() => undefined} />);
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Compare mode" }), "content");
  const selection = await screen.findByRole("checkbox", { name: "Select docs/readme.md" });
  expect(selection).not.toBeChecked();
  expect(selection).toBeDisabled();
  expect(screen.getByText("256 MiB read limit")).toBeVisible();
  await waitFor(() => expect(screen.getByRole("button", { name: "Copy from web to db" })).toBeDisabled());
  expect(screen.queryByText("The two directories have matching file contents.")).not.toBeInTheDocument();
});

describe("copying the chosen differences", () => {
  const pelican = { alias: "pelican", path: "/srv/releases" };
  const mirage = { alias: "mirage", path: "/srv/backups" };
  const entry = (root: string, relativePath: string, type: RemoteEntry["type"] = "file"): RemoteEntry => ({
    name: relativePath.split("/").at(-1)!, path: `${root}/${relativePath}`, type, size: 12, mode: "-rw-r--r--", modifiedAt: "2026-12-20T00:00:00Z", revision: `${root}/${relativePath}`,
  });
  const leftOnly = (path: string, type?: RemoteEntry["type"]) => ({ relativePath: path, status: "left_only" as const, left: entry(pelican.path, path, type) });
  const unchanged = (path: string) => ({ relativePath: path, status: "same" as const, left: entry(pelican.path, path), right: entry(mirage.path, path) });
  const changed = (path: string, type?: RemoteEntry["type"]) => ({ relativePath: path, status: "different" as const, left: entry(pelican.path, path, type), right: entry(mirage.path, path, type) });

  async function compare(entries: DirectoryComparison["entries"], sides = { left: pelican, right: mirage }) {
    vi.mocked(sftpApi.compareDirectories).mockResolvedValue({ leftPath: sides.left.path, rightPath: sides.right.path, entries });
    const onDismiss = vi.fn();
    render(<SFTPCompareDialog left={sides.left} right={sides.right} onDismiss={onDismiss} />);
    await screen.findAllByRole("checkbox");
    return onDismiss;
  }
  // sent は、転送に積んだものを、送り先のパスと上書きするかで並べたもの。
  const sent = () => vi.mocked(sftpTransferManager.addRemoteTransfers).mock.calls.flatMap(([transfers]) => transfers.map(({ targetPath, kind, overwrite }) => ({ targetPath, kind, overwrite })));

  beforeEach(() => {
    vi.mocked(sftpTransferManager.addRemoteTransfers).mockReset().mockResolvedValue([]);
    vi.mocked(sftpApi.mkdir).mockReset().mockResolvedValue(entry(mirage.path, "app", "directory"));
  });

  it("asks before overwriting, naming the host and every file that will be replaced", async () => {
    const onDismiss = await compare([leftOnly("app.tar.gz"), changed("nginx.conf"), changed("notes.txt")]);

    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    const confirmation = await screen.findByRole("dialog", { name: "Overwrite files?" });
    expect(confirmation).toHaveTextContent("Files to overwrite on mirage: 2. This cannot be undone.");
    expect(within(confirmation).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["nginx.conf", "notes.txt"]);
    expect(sftpTransferManager.addRemoteTransfers).not.toHaveBeenCalled();

    await userEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(sftpTransferManager.addRemoteTransfers).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "Select nginx.conf" })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Overwrite files?" })).getByRole("button", { name: "Overwrite and copy" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(sent()).toEqual([
      { targetPath: "/srv/backups/app.tar.gz", kind: "file", overwrite: false },
      { targetPath: "/srv/backups/nginx.conf", kind: "file", overwrite: true },
      { targetPath: "/srv/backups/notes.txt", kind: "file", overwrite: true },
    ]);
  });

  it("copies at once when nothing at the destination would be replaced", async () => {
    const onDismiss = await compare([leftOnly("app.tar.gz"), changed("notes.txt")]);

    await userEvent.click(screen.getByRole("checkbox", { name: "Select notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(sent()).toEqual([{ targetPath: "/srv/backups/app.tar.gz", kind: "file", overwrite: false }]);
  });

  it("names the files inside a folder that is on both sides, and copies that folder whole", async () => {
    await compare([changed("conf", "directory"), changed("conf/nginx.conf"), leftOnly("conf/new.conf")]);

    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    const confirmation = await screen.findByRole("dialog", { name: "Overwrite files?" });
    expect(confirmation).toHaveTextContent("Files to overwrite on mirage: 1. This cannot be undone.");
    expect(within(confirmation).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["conf/nginx.conf"]);
    await userEvent.click(within(confirmation).getByRole("button", { name: "Overwrite and copy" }));
    await waitFor(() => expect(sent()).toEqual([{ targetPath: "/srv/backups/conf", kind: "folder", overwrite: true }]));
  });

  it("does not rewrite the files that are the same on both sides when their folder is copied", async () => {
    await compare([changed("conf", "directory"), changed("conf/nginx.conf"), unchanged("conf/tls.conf"), leftOnly("conf/new", "directory"), leftOnly("conf/new/a.conf")]);

    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    const confirmation = await screen.findByRole("dialog", { name: "Overwrite files?" });
    expect(within(confirmation).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["conf/nginx.conf"]);
    await userEvent.click(within(confirmation).getByRole("button", { name: "Overwrite and copy" }));
    await waitFor(() => expect(sent()).toEqual([
      { targetPath: "/srv/backups/conf/nginx.conf", kind: "file", overwrite: true },
      { targetPath: "/srv/backups/conf/new", kind: "folder", overwrite: false },
    ]));
  });

  it("sends only the new file of a folder whose other files are the same, without asking", async () => {
    const onDismiss = await compare([changed("conf", "directory"), leftOnly("conf/new.conf"), unchanged("conf/tls.conf")]);

    // 逆の向きには、送る差分が無い。
    expect(screen.getByRole("button", { name: "Copy from mirage to pelican" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(sent()).toEqual([{ targetPath: "/srv/backups/conf/new.conf", kind: "file", overwrite: false }]);
  });

  // 上書きを承認していないので、比較したあとでコピー先に同じ名前のファイルができていたら、確認待ちで止まるように送る。
  it("sends the new files of a shared folder one by one, without permission to overwrite, when none of them replaces a file", async () => {
    const onDismiss = await compare([changed("conf", "directory"), leftOnly("conf/a.conf"), leftOnly("conf/sites", "directory"), leftOnly("conf/sites/b.conf")]);

    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(sent()).toEqual([
      { targetPath: "/srv/backups/conf/a.conf", kind: "file", overwrite: false },
      { targetPath: "/srv/backups/conf/sites", kind: "folder", overwrite: false },
    ]);
  });

  it("refuses more differences than fit in the transfer list before asking to overwrite", async () => {
    await compare(Array.from({ length: maxTransferJobs + 1 }, (_, index) => changed(`notes-${index}.txt`)));

    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(`${maxTransferJobs + 1} are selected`);
    expect(screen.queryByRole("dialog", { name: "Overwrite files?" })).not.toBeInTheDocument();
    expect(sftpTransferManager.addRemoteTransfers).not.toHaveBeenCalled();
  });

  it("leaves a file alone when it is unchecked inside a checked folder", async () => {
    await compare([changed("conf", "directory"), changed("conf/nginx.conf"), changed("conf/tls.conf")]);

    await userEvent.click(screen.getByRole("checkbox", { name: "Select conf/tls.conf" }));
    expect(screen.getByRole("checkbox", { name: "Select conf" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    const confirmation = await screen.findByRole("dialog", { name: "Overwrite files?" });
    expect(within(confirmation).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["conf/nginx.conf"]);
    await userEvent.click(within(confirmation).getByRole("button", { name: "Overwrite and copy" }));
    await waitFor(() => expect(sent()).toEqual([{ targetPath: "/srv/backups/conf/nginx.conf", kind: "file", overwrite: true }]));
    expect(sftpApi.mkdir).not.toHaveBeenCalled();
  });

  it("checks and unchecks everything inside a folder with the folder", async () => {
    await compare([changed("conf", "directory"), changed("conf/nginx.conf"), changed("notes.txt")]);

    await userEvent.click(screen.getByRole("checkbox", { name: "Select conf" }));
    expect(screen.getByRole("checkbox", { name: "Select conf/nginx.conf" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select notes.txt" })).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select conf" }));
    expect(screen.getByRole("checkbox", { name: "Select conf/nginx.conf" })).toBeChecked();

    // 配下を1つ外すとフォルダも外れ、戻すとフォルダも戻る。
    await userEvent.click(screen.getByRole("checkbox", { name: "Select conf/nginx.conf" }));
    expect(screen.getByRole("checkbox", { name: "Select conf" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select conf/nginx.conf" }));
    expect(screen.getByRole("checkbox", { name: "Select conf" })).toBeChecked();
  });

  it("makes the folders the destination lacks when only a part of a new folder is copied", async () => {
    vi.mocked(sftpApi.mkdir).mockRejectedValueOnce(new ApiError("sftp_exists", 409, null));
    await compare([leftOnly("app", "directory"), leftOnly("app/bin", "directory"), leftOnly("app/bin/run"), leftOnly("app/bin/stop"), leftOnly("app/readme.md")]);

    await userEvent.click(screen.getByRole("checkbox", { name: "Select app/readme.md" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select app/bin/stop" }));
    await userEvent.click(screen.getByRole("button", { name: "Copy from pelican to mirage" }));
    await waitFor(() => expect(sent()).toEqual([{ targetPath: "/srv/backups/app/bin/run", kind: "file", overwrite: false }]));
    expect(vi.mocked(sftpApi.mkdir).mock.calls).toEqual([["mirage", "/srv/backups/app"], ["mirage", "/srv/backups/app/bin"]]);
  });

  it("offers no copy in a direction that has nothing to send", async () => {
    await compare([leftOnly("app.tar.gz")]);

    expect(screen.getByRole("button", { name: "Copy from pelican to mirage" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Copy from mirage to pelican" })).toBeDisabled();
    expect(screen.getByRole("cell", { name: "pelican only" })).toBeVisible();
  });

  it("tells two folders of one host apart by their names", async () => {
    await compare([changed("notes.txt")], { left: { alias: "pelican", path: "/srv/releases" }, right: { alias: "pelican", path: "/srv/backups" } });

    await userEvent.click(screen.getByRole("button", { name: "Copy from releases to backups" }));
    expect(await screen.findByRole("dialog", { name: "Overwrite files?" })).toHaveTextContent("Files to overwrite on backups: 1.");
  });
});
