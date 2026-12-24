import type { Translate } from "../i18n/context";
import { connectionName } from "./connectionName";
import type { SFTPLocation } from "./sftpLocation";

function lastSegment(path: string): string {
  return path.split("/").filter((segment) => segment !== "").at(-1) ?? path;
}

// comparisonSideNames は、比べる2つのフォルダの呼び名である。ふつうは接続名で呼ぶ。同じ接続先の2つは接続名では
// 見分けられないので、タブと同じくフォルダの名前で呼び、名前も同じならパスで呼ぶ。
export function comparisonSideNames(t: Translate, { left, right }: { left: SFTPLocation; right: SFTPLocation }): { left: string; right: string } {
  if (left.alias !== right.alias) return { left: connectionName(t, left.alias), right: connectionName(t, right.alias) };
  const folders = { left: lastSegment(left.path), right: lastSegment(right.path) };
  return folders.left === folders.right ? { left: left.path, right: right.path } : folders;
}
