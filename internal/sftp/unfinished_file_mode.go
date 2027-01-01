package sftp

import "io/fs"

// unfinishedFileMode は、公開するまで中身を見せない一時ファイルの権限である。公開するときの権限を初めから付けないのは、
// 所有者の書き込みが無い権限（0444 など）だと、続きを書くために開けなくなるためである。
const unfinishedFileMode fs.FileMode = 0o600

// readableByEveryone は、グループとほかのユーザーが読める権限である。
const readableByEveryone fs.FileMode = 0o044

// hideUnfinishedFile は、公開するときの権限を付けるまで、temporary を接続ユーザーだけが読めるようにする。サーバーの
// 既定の権限のままでは、公開したあとは読めない人に、途中の中身が見える。中身を書く前に呼ぶ。
func hideUnfinishedFile(remote Remote, temporary string) error {
	return remote.Chmod(temporary, unfinishedFileMode)
}

// needsHidingUntilPublished は、final の権限で公開するファイルの中身を、公開するまで隠すかを返す。だれでも読めるファイルに
// なるなら隠さない。フォルダのコピーで、ファイルの数だけ往復が増えるのを避けるためである。
func needsHidingUntilPublished(final fs.FileMode) bool {
	return final&readableByEveryone != readableByEveryone
}
