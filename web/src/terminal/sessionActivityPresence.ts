import { activityGroupOrder, activityRowKey, type ActivityGroup, type ActivityGroupRows, type ActivitySession } from "./sessionActivity";

// 状態ごとの並びに出している行とまとまりを、出る・消える動きのために持つ。消えた行は、消える動きが終わるまで
// 前と同じ所に残す（leaving）。新しく出た行には entering を付け、出る動きを一度だけ付ける。

export type ShownActivityRow = { key: string; entry: ActivitySession; entering: boolean; leaving: boolean };
export type ShownActivityGroup = { group: ActivityGroup; rows: ShownActivityRow[]; entering: boolean; leaving: boolean };

// firstShownGroups は、一覧を出し始めたときの形である。一覧そのものがフェードで出るので、行ごとの出る動きは付けない。
export function firstShownGroups(groups: readonly ActivityGroupRows[]): ShownActivityGroup[] {
  return groups.map(({ group, entries }) => ({
    group,
    entering: false,
    leaving: false,
    rows: entries.map((entry) => ({ key: activityRowKey(entry), entry, entering: false, leaving: false })),
  }));
}

// nextShownGroups は、前に出していた形 before に、今の並び groups を当てる。ほかのまとまりへ移った行は消える
// 行ではなく、移った先に出る（位置の動きは FlipMoves が付ける）。どこにも無くなった行は、前のまとまりの、前の
// 位置に leaving のまま残す。行が消える途中のまとまりも、行が無くなるまで残す。
export function nextShownGroups(before: readonly ShownActivityGroup[], groups: readonly ActivityGroupRows[]): ShownActivityGroup[] {
  const keysNow = new Set(groups.flatMap(({ entries }) => entries.map(activityRowKey)));
  const keysBefore = new Set(before.flatMap(({ rows }) => rows.map((row) => row.key)));
  return activityGroupOrder.flatMap((group) => {
    const shownBefore = before.find((candidate) => candidate.group === group);
    const entries = groups.find((candidate) => candidate.group === group)?.entries ?? [];
    const rows = entries.map((entry): ShownActivityRow => {
      const key = activityRowKey(entry);
      return { key, entry, entering: !keysBefore.has(key), leaving: false };
    });
    const withLeaving = keepLeavingRows(shownBefore?.rows ?? [], rows, keysNow);
    // 行がみなほかのまとまりへ移ったまとまりも、見出しが消える動きのあいだは残す。
    if (withLeaving.length === 0 && shownBefore === undefined) return [];
    return [{ group, rows: withLeaving, entering: shownBefore === undefined, leaving: rows.length === 0 }];
  });
}

// keepLeavingRows は、before にあって今どこにも無い行を、before ですぐ前にあった行の後ろに差し込む。
function keepLeavingRows(before: readonly ShownActivityRow[], rows: readonly ShownActivityRow[], keysNow: ReadonlySet<string>): ShownActivityRow[] {
  const result = [...rows];
  before.forEach((row, index) => {
    if (keysNow.has(row.key)) return;
    const leaving = { ...row, entering: false, leaving: true };
    const previousKeys = before.slice(0, index).map((earlier) => earlier.key).reverse();
    const after = previousKeys.map((key) => result.findIndex((placed) => placed.key === key)).find((placed) => placed >= 0);
    result.splice(after === undefined ? 0 : after + 1, 0, leaving);
  });
  return result;
}

// leavingKeys は、消える途中の行とまとまりの名前である。まとまりは groupLeavingKey の形にする。
export function leavingKeys(groups: readonly ShownActivityGroup[]): string[] {
  return groups.flatMap((group) => [
    ...(group.leaving ? [groupLeavingKey(group.group)] : []),
    ...group.rows.filter((row) => row.leaving).map((row) => row.key),
  ]);
}

function groupLeavingKey(group: ActivityGroup): string {
  return `group:${group}`;
}

// withoutLeftRows は、消える動きの終わった行とまとまりを除く。消えたまとまりは、行が残っていなければ除く。
export function withoutLeftRows(groups: readonly ShownActivityGroup[], left: ReadonlySet<string>): ShownActivityGroup[] {
  return groups.flatMap((group) => {
    const rows = group.rows.filter((row) => !(row.leaving && left.has(row.key)));
    const groupLeft = group.leaving && left.has(groupLeavingKey(group.group));
    return rows.length === 0 && (groupLeft || group.rows.length > 0) ? [] : [{ ...group, rows }];
  });
}

// shownLayoutKey は、並びの形を1つの文字列にする。行の中の文が変わっても、形が同じなら同じ文字列になる。
export function shownLayoutKey(groups: readonly ShownActivityGroup[]): string {
  return groups.map(({ group, rows, leaving }) => `${group}${leaving ? "-" : ""}:${rows.map((row) => `${row.key}${row.leaving ? "-" : ""}`).join(",")}`).join("|");
}

// activityLayoutKey は、今の並び（まだ出す形にしていないもの）の形である。これが変わったときだけ、出す形を作り直す。
export function activityLayoutKey(groups: readonly ActivityGroupRows[]): string {
  return groups.map(({ group, entries }) => `${group}:${entries.map(activityRowKey).join(",")}`).join("|");
}
