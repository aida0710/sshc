package sftp

import (
	"errors"
	"io/fs"
	"os"
)

// 上書きは、隣に書いた一時ファイルの名前を、元のファイルの名前に変えて行う。名前を変えるだけでは、元のファイルの
// 属性が一時ファイルのものに替わるので、公開する直前の一時ファイルに、元のファイルの属性を付ける。

// inheritLocalPermissions は、手元のファイル replaced の権限を、公開する前の temporary に付ける。もう同じなら何もしない。
// 権限を持たないファイルシステム（FAT や Android の共有ストレージ）では、どのファイルも同じ権限に見え、変更を断られる
// ことがある。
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

// inheritReplacedAttributes は、target にある通常のファイルの所有者・グループと権限を、公開する前の temporary に付ける。
// target に無ければ何もせず、新しいファイルとしてサーバーの既定のままにする。
func inheritReplacedAttributes(temporary temporaryFile, target string) error {
	replaced, err := replacedRemoteFile(temporary.remote, target)
	if err != nil || replaced == nil {
		return err
	}
	// グループを合わせる前に権限を付けると、グループに読ませる権限のファイルを、接続ユーザーのグループが読めてしまう。
	if err := inheritOwnership(temporary.remote, temporary.path, replaced); err != nil {
		return err
	}
	return temporary.setPermissions(replaced.Mode().Perm())
}

// inheritReplacedOwnership は、target にある通常のファイルの所有者とグループだけを temporary に付ける。権限を転送元に
// 合わせる、接続先の間のコピーが使う。
func inheritReplacedOwnership(remote Remote, temporary, target string) error {
	replaced, err := replacedRemoteFile(remote, target)
	if err != nil || replaced == nil {
		return err
	}
	return inheritOwnership(remote, temporary, replaced)
}

// inheritOwnership は、replaced の所有者とグループを temporary に付ける。root でない接続ユーザーは所有者を変えられず、
// グループは自分の入っているものにだけ変えられるので、所有者を変えられなければグループだけを合わせる。
//
// それも断られたとき（サーバーが所有者の変更に対応しないときも）は、失敗にせず、接続ユーザーのファイルとして公開する。
// 失敗にすると、ほかのユーザーのファイルを編集して保存することが、まったくできなくなる。
func inheritOwnership(remote Remote, temporary string, replaced fs.FileInfo) error {
	ownerRemote, supported := optionalRemote(remote).(OwnershipRemote)
	wanted, known := ownershipFrom(replaced)
	if !supported || !known {
		return nil
	}
	created, err := remote.Lstat(temporary)
	if err != nil {
		return err
	}
	current, known := ownershipFrom(created)
	if !known || current == wanted {
		return nil
	}
	if err := ownerRemote.Chown(temporary, wanted.UID, wanted.GID); err == nil || current.GID == wanted.GID {
		return nil
	}
	_ = ownerRemote.Chown(temporary, current.UID, wanted.GID)
	return nil
}
