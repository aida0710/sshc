//go:build unix

package sshclient

import (
	"io/fs"
	"os"
	"syscall"
)

// othersPermission は、持ち主以外（グループとほかのユーザー）の権限のビットである。OpenSSH の ssh は、このどれかが
// 付いている秘密鍵を使わない。
const othersPermission = 0o077

// permissionForOthers は、秘密鍵のファイルに持ち主以外の権限が付いているかと、その権限を返す。
//
// OpenSSH と同じく、自分が持ち主のファイルだけを見る。ほかの人（管理者など）が持ち主なら、権限を決めるのは自分ではない。
func permissionForOthers(path string) (fs.FileMode, bool) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, false
	}
	owner, ok := info.Sys().(*syscall.Stat_t)
	if !ok || int(owner.Uid) != os.Getuid() {
		return 0, false
	}
	permission := info.Mode().Perm()
	return permission, permission&othersPermission != 0
}
