import { describe, expect, it } from "vitest";
import type { RemoteEntry } from "./api";
import { sortEntries } from "./sftpEntrySort";

function entry(name: string, attributes: Pick<RemoteEntry, "type" | "size"> & Partial<RemoteEntry>): RemoteEntry {
  return { name, path: `/srv/${name}`, mode: "0644", modifiedAt: "2026-08-24T10:00:00Z", revision: name, ...attributes };
}

// 一覧がサイズを「—」と表示する項目は、エンジンの返す size（フォルダの4096など）が、ファイルの大きさのあいだに
// 入る値になっている。
const entries = [
  entry("archive.tar", { type: "file", size: 9000 }),
  entry("assets", { type: "directory", size: 4096 }),
  entry("current", { type: "symlink", size: 14, linkTarget: "releases/42", targetType: "directory" }),
  entry("empty.log", { type: "file", size: 0 }),
  entry("gone", { type: "symlink", size: 7, linkTarget: "missing" }),
  entry("latest.tar", { type: "symlink", size: 5000, linkTarget: "archive.tar", targetType: "file" }),
  entry("notes.txt", { type: "file", size: 12 }),
  entry("queue", { type: "other", size: 0 }),
];

function namesBySize(direction: "ascending" | "descending"): string[] {
  return sortEntries(entries, { key: "size", direction }).map(({ name }) => name);
}

describe("sorting a folder by size", () => {
  it("lists the entries shown without a size first when ascending, in the order they came", () => {
    expect(namesBySize("ascending")).toEqual([
      "assets", "current", "gone", "queue",
      "empty.log", "notes.txt", "latest.tar", "archive.tar",
    ]);
  });

  it("lists the entries shown without a size last when descending, in the order they came", () => {
    expect(namesBySize("descending")).toEqual([
      "archive.tar", "latest.tar", "notes.txt", "empty.log",
      "assets", "current", "gone", "queue",
    ]);
  });
});
