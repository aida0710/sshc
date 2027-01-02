import type { HostIdentity, Overview } from "../api/config";
import { renamedGroup } from "../rules/groupPath";
import { identityKey } from "./connectionBrowser";

// Where a host lands after a move is decided by the engine; the page only
// knows the alias and the group it asked for. These helpers find the moved
// host in the refreshed overview so the selection can follow it.

// movedHostIdentity returns the identity the host has after moving into
// group, or undefined when the refreshed overview does not show it there.
export function movedHostIdentity(overview: Overview | null, alias: string, group: string): HostIdentity | undefined {
  return overview?.hosts.find((host) => host.identity.alias === alias && host.group === group)?.identity;
}

// identityAfterBlockEdit は、Host ブロックをテキストで書き換えて edited の接続名が無くなったときの、新しい名前の接続先で
// ある。前後の一覧を比べ、同じファイルに新しく現れた接続先が1つだけのときに、それと決める。既にある名前や「Host *」に
// 書き換えたときは決められないので、null にする。
export function identityAfterBlockEdit({ before, after, edited }: { before: Overview; after: Overview; edited: HostIdentity }): HostIdentity | null {
  const known = new Set(before.hosts.map((host) => identityKey(host.identity)));
  const appeared = after.hosts
    .map((host) => host.identity)
    .filter((identity) => identity.path === edited.path && identity.alias !== "" && !known.has(identityKey(identity)));
  return appeared.length === 1 ? appeared[0]! : null;
}

// groupAfterRename returns the group the selected host belongs to after the
// group `from` (and everything below it) is renamed to `to`, or null when the
// selection is outside the renamed subtree.
export function groupAfterRename(selectedGroup: string | undefined, from: string, to: string): string | null {
  return selectedGroup === undefined ? null : renamedGroup(selectedGroup, from, to);
}
