// groupFilesFolder は、グループのファイルの置き場である。sshc が生成する Include の行が読むので、別の Include を足すと、
// 次のグループの保存を sshc エンジンが断る。エンジンも同じ所のファイルを断る（include_path_in_connections）。
const groupFilesFolder = "connections/";

// isAddableToInclude は、path のファイルに［Includeに追加］を出すかを返す。
export function isAddableToInclude(path: string, unincludedFiles: readonly string[]): boolean {
  return unincludedFiles.includes(path) && !path.startsWith(groupFilesFolder);
}
