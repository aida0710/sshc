import { compareText } from "../ui/compareText";
import { ordered, type SortDirection } from "../ui/tableSort";
import type { RemoteEntry } from "./api";
import { listedSize } from "./entryKind";

export const sftpSortColumns = ["name", "type", "size", "modified", "uid", "gid"] as const;
export type SFTPSort = typeof sftpSortColumns[number];
export type SFTPSortState = { key: SFTPSort; direction: SortDirection };

// 一覧が「—」と表示する値は、どの値よりも小さいものとして並べる。サイズと ID は0以上なので、0とも混ざらない。
const unlistedValue = -1;

function compareListedNumbers(left: number | undefined, right: number | undefined): number {
  return (left ?? unlistedValue) - (right ?? unlistedValue);
}

export function sortEntries(entries: RemoteEntry[], sort: SFTPSortState): RemoteEntry[] {
  return ordered(
    entries,
    (left, right) => {
      switch (sort.key) {
        case "uid": return compareListedNumbers(left.uid, right.uid);
        case "gid": return compareListedNumbers(left.gid, right.gid);
        case "type": return compareText(left.type, right.type);
        case "size": return compareListedNumbers(listedSize(left), listedSize(right));
        case "modified": return Date.parse(left.modifiedAt) - Date.parse(right.modifiedAt);
        case "name": return compareText(left.name, right.name);
      }
    },
    sort.direction,
  );
}
