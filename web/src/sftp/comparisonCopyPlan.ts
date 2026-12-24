import type { DirectoryComparison } from "./api";
import type { SFTPLocation } from "./sftpLocation";
import { ancestorPaths } from "./transfers";
import type { RemoteTransferSelection } from "./transferManager";

type DirectoryDifference = DirectoryComparison["entries"][number];

export type ComparisonSide = "left" | "right";

// ComparisonCopyPlan は、選択した差分を一方からもう一方へコピーするときにすること。確認に並べるファイルと、転送に渡す
// ものを1つの計算から作り、並べなかったファイルを上書きしないようにする。
export type ComparisonCopyPlan = {
  // missingFolders は、コピー先に無い親のフォルダを浅い順に並べたもの。ファイルの転送は親を作らないので、先に作る。
  missingFolders: string[];
  transfers: RemoteTransferSelection[];
  // overwrittenFiles は、コピー先で置き換えるファイルの、比較したフォルダからの相対パス。
  overwrittenFiles: string[];
};

export function comparisonCopyPlan({ comparison, selected, from, left, right }: {
  comparison: DirectoryComparison;
  selected: ReadonlySet<string>;
  from: ComparisonSide;
  left: SFTPLocation;
  right: SFTPLocation;
}): ComparisonCopyPlan {
  const to = from === "left" ? "right" : "left";
  const aliases = { left: left.alias, right: right.alias };
  const roots = { left: comparison.leftPath, right: comparison.rightPath };
  const pathOn = (side: ComparisonSide, relativePath: string) => `${roots[side] === "/" ? "" : roots[side]}/${relativePath}`;

  const chosen = comparison.entries.filter((difference) => selected.has(difference.relativePath) && difference[from] !== undefined);
  // フォルダとファイルの入れ替えは、上書きを承認していても転送が失敗し、コピー先は変わらない。
  const overwrittenFiles = chosen.filter((difference) => [difference.left, difference.right].every((entry) => entry !== undefined && entry.type !== "directory"))
    .map((difference) => difference.relativePath);
  // 選択したフォルダは、配下の差分もすべて選択している（comparisonSelection）。フォルダごと送れるものは、配下を別に送らない。
  const wholeFolders = foldersToSendWhole({ comparison, chosen, from, overwrittenFiles });
  const sent = chosen.filter((difference) =>
    (wholeFolders.has(difference.relativePath) || !isFolderOnBothSides(difference)) &&
    !ancestorPaths(difference.relativePath).some((folder) => wholeFolders.has(folder)));
  const absentAtTarget = new Set(comparison.entries.filter((difference) => difference[to] === undefined).map((difference) => difference.relativePath));

  return {
    missingFolders: [...new Set(sent.flatMap((difference) => ancestorPaths(difference.relativePath)))]
      .filter((folder) => absentAtTarget.has(folder)).map((folder) => pathOn(to, folder)),
    transfers: sent.flatMap((difference) => {
      const source = difference[from];
      return source === undefined ? [] : [{
        sourceAlias: aliases[from], targetAlias: aliases[to],
        sourcePath: pathOn(from, difference.relativePath),
        targetPath: pathOn(to, difference.relativePath),
        kind: source.type === "directory" ? "folder" as const : "file" as const,
        name: source.name,
        totalBytes: source.type === "file" ? source.size : -1,
        overwrite: difference[to] !== undefined,
      }];
    }),
    overwrittenFiles,
  };
}

// foldersToSendWhole は、選択したフォルダのうち、1つの転送で送ってよいものである。両側にあるフォルダの転送は、中のファイルを
// すべて上書きする許可（overwrite）が無いと始まらない。確認に並ばないファイルを書き直さないように、確認に並ぶファイルを
// 含まないフォルダと、両側で同じファイルを含むフォルダは、中の差分を1つずつ送る。
function foldersToSendWhole({ comparison, chosen, from, overwrittenFiles }: {
  comparison: DirectoryComparison;
  chosen: DirectoryDifference[];
  from: ComparisonSide;
  overwrittenFiles: string[];
}): Set<string> {
  const withOverwrittenFile = new Set(overwrittenFiles.flatMap(ancestorPaths));
  const withSameFile = new Set(comparison.entries.filter((difference) => difference.status === "same" && !isFolderOnBothSides(difference))
    .flatMap((difference) => ancestorPaths(difference.relativePath)));
  return new Set(chosen.filter((difference) => difference[from]?.type === "directory" &&
    (!isFolderOnBothSides(difference) || (withOverwrittenFile.has(difference.relativePath) && !withSameFile.has(difference.relativePath))))
    .map((difference) => difference.relativePath));
}

function isFolderOnBothSides({ left, right }: DirectoryDifference): boolean {
  return left?.type === "directory" && right?.type === "directory";
}
