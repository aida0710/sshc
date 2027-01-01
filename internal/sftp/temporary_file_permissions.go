package sftp

import (
	"io"
	"io/fs"
)

// permissionsHandle は、開いているファイルの権限を、パスを使わずに変えられるハンドルである。pkg/sftp の File がこれに当たり、
// FSETSTAT で送る。
type permissionsHandle interface {
	Chmod(mode fs.FileMode) error
}

// temporaryFile は、公開する前に権限を変える、リモートの一時ファイルである。
type temporaryFile struct {
	remote Remote
	path   string
	// writer は、書き込みのために開いているハンドルである。開いていないときは nil にする。
	writer io.Writer
}

// setPermissions は、一時ファイルの権限を mode にする。開いているハンドルがあれば、それで変える。
//
// パスで変える要求は、リンクをたどらない lsetstat@openssh.com で送る（client_no_follow.go）。OpenSSH の sftp-server は、
// これを fchmodat の AT_SYMLINK_NOFOLLOW で行う。glibc がこのフラグに対応したのは 2.32 からなので、それより古いサーバーは、
// 通常のファイルでも断る見込みである。ハンドルで変える要求は、このフラグを使わず、名前もたどらない。
func (file temporaryFile) setPermissions(mode fs.FileMode) error {
	if handle, ok := file.writer.(permissionsHandle); ok {
		// ハンドルでの変更に対応しないサーバーでは、パスで変える。
		if err := handle.Chmod(mode); err == nil {
			return nil
		}
	}
	return file.remote.Chmod(file.path, mode)
}
