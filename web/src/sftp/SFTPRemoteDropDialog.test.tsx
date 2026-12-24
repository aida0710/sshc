import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { RemoteEntry } from "./api";
import { SFTPRemoteDropDialog } from "./SFTPRemoteDropDialog";
import type { RemoteDrop } from "./useSFTPTransfers";

// 検索結果には、別のフォルダにある同じ名前のファイルが並ぶことがある。
it("tells files with the same name in different folders apart", () => {
  const entries = ["/srv/blog/nginx.conf", "/srv/shop/nginx.conf"].map((path): RemoteEntry => (
    { name: "nginx.conf", path, type: "file", size: 8, mode: "-rw-r--r--", modifiedAt: "2026-12-20T08:00:00Z", revision: path }
  ));
  const drop = { payload: { alias: "pelican", entries }, target: { source: { alias: "mirage" }, path: "/srv/backups" } } as unknown as RemoteDrop;
  render(<SFTPRemoteDropDialog drop={drop} onAccept={vi.fn()} onDismiss={vi.fn()} />);

  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["/srv/blog/nginx.conf", "/srv/shop/nginx.conf"]);
});
