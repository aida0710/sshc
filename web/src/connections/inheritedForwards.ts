import type { HostDetail, Overview } from "../api/config";
import { forwardKindForKeyword } from "../forwarding/portForwarding";
import { groupAncestry } from "../rules/groupPath";

// ForwardOrigin は、継承元の場所である。group は、グループの設定から来たときのグループの名前（ほかから来たときは ""）。
// heading は「Host *」のようなブロックの見出しで、どのブロックにも入っていない行では ""。
export type ForwardOrigin = { group: string; heading: string; file: string; line: number };

// InheritedForward は、接続先のブロックの外に書いてあり、接続したときに一緒に開く転送1つである。
export type InheritedForward = { keyword: string; values: string[]; origin: ForwardOrigin };

type GroupSources = Pick<Overview, "groups" | "metadata">;

// inheritedForwards は、接続先がグループの設定や Host * などから継承する転送を返す。転送は、ほかの設定と違って最初の値だけが
// 残るのではなく、読んだものがすべて開く。
export function inheritedForwards(detail: HostDetail, { groups, metadata }: GroupSources): InheritedForward[] {
  const { file, group = "" } = detail.form.entry;
  const ownFile = shownPath(file);
  const ownLines = new Set(detail.form.fields.map((field) => field.line));
  const takeGroupDeclaring = groupForwardTaker(groups, group);
  return detail.effective.entries
    .filter(({ keyword, source }) => forwardKindForKeyword(keyword) !== undefined
      && !(shownPath(source) === ownFile && ownLines.has(source.line ?? 0)))
    .map(({ keyword, values, source }) => ({
      keyword,
      // sshcエンジンは、転送の値を「待ち受け 転送先」の1つの文字列で返す。
      values: wordsOf(values),
      origin: {
        group: source.path !== undefined && source.path === metadata.groupsFile ? takeGroupDeclaring(keyword, values) : "",
        heading: source.condition ?? "",
        file: shownPath(source),
        line: source.line ?? 0,
      },
    }));
}

// groupForwardTaker は、グループの設定から生成したファイルの転送が、どのグループのものかを答える関数を返す。生成したファイルの
// 見出しは接続名なので、グループの名前は設定の側から探す。親と子のグループが同じ転送を持つときは、ファイルでも子が先に
// 並ぶので、近いグループから1つずつ割り当てる。
function groupForwardTaker(groups: Overview["groups"], group: string): (keyword: string, values: readonly string[]) => string {
  const declared = groupAncestry(group).flatMap((name) =>
    (groups.find((candidate) => candidate.name === name)?.settings ?? []).map((setting) => ({ name, written: writtenAs(setting.keyword, setting.values) })));
  return (keyword, values) => {
    const index = declared.findIndex(({ written }) => written === writtenAs(keyword, values));
    return index < 0 ? "" : declared.splice(index, 1)[0]!.name;
  };
}

function writtenAs(keyword: string, values: readonly string[]): string {
  return [keyword.toLowerCase(), ...wordsOf(values)].join(" ");
}

function wordsOf(values: readonly string[]): string[] {
  return values.join(" ").split(/\s+/u).filter((word) => word !== "");
}

function shownPath({ path, absolute }: { path?: string; absolute?: string }): string {
  return path ?? absolute ?? "";
}
