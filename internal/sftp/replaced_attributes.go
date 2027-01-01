package sftp

import (
	"errors"
	"io/fs"
	"os"
)

// 上書きは、隣に書いた一時ファイルの名前を、元のファイルの名前に変えて行う。名前を変えるだけでは、元のファイルの
// 属性が一時ファイルのものに替わるので、公開する直前の一時ファイルに、元のファイルの属性を付ける。

// inheritLocalPermissions は、手元のファイル replaced の権限を、公開する前の temporary に付ける。もう同じなら何もしない。
// 権限を持たないファイルシステム（FAT や Android の共有ストレージ）では、どのファイルも同じ権限に見え、変更は断られる。
func inheritLocalPermissions(root *os.Root, temporary string, replaced fs.FileInfo) error {
	created, err := root.Lstat(temporary)
	if err != nil {
		return err
	}
	if created.Mode().Perm() == replaced.Mode().Perm() {
		return nil
	}
	return root.Chmod(temporary, replaced.Mode().Perm())
}

// replacedRemoteFile は、一時ファイルを公開すると置き換わる通常のファイルを target から読む。無いときは nil を返す。
// 通常のファイルでないときも nil を返す。リンクはリンク自身が置き換わるので、リンクの権限は引き継ぐものではない。
func replacedRemoteFile(remote Remote, target string) (fs.FileInfo, error) {
	info, err := remote.Lstat(target)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !metadataTypeKnown(info) || !info.Mode().IsRegular() {
		return nil, nil
	}
	return info, nil
}

// inheritReplacedAttributes は、replacedRemoteFile の返した replaced の属性を temporary に付ける。replaced が nil
// （新しいファイル）なら何もせず、サーバーの既定の権限のままにする。
func inheritReplacedAttributes(remote Remote, temporary string, replaced fs.FileInfo) error {
	if replaced == nil {
		return nil
	}
	return remote.Chmod(temporary, replaced.Mode().Perm())
}
