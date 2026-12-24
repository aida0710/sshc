package sftp

import (
	"io/fs"
	"strconv"
)

func ParseChmodMode(mode string) (fs.FileMode, error) {
	if len(mode) != 3 && (len(mode) != 4 || mode[0] != '0') {
		return 0, fs.ErrInvalid
	}
	for _, digit := range mode {
		if digit < '0' || digit > '7' {
			return 0, fs.ErrInvalid
		}
	}
	parsed, err := strconv.ParseUint(mode, 8, 9)
	return fs.FileMode(parsed), err
}

// permissionsForDirectory は、フォルダの setuid・setgid・sticky を残して、権限だけを permissions に変えた mode を返す。
//
// 権限変更の画面は 3 桁で、この 3 つを見せも変えもしない。消すと、共有フォルダに作るファイルのグループが変わったり、
// だれでも書けるフォルダでほかの人がファイルを消せるようになったりするうえ、sshc からは戻せない。chmod コマンドも、
// 3 桁の指定ではフォルダの setuid と setgid を消さない。ファイルのほうは chmod コマンドに合わせて 3 つとも消す。
func permissionsForDirectory(directory fs.FileInfo, permissions fs.FileMode) fs.FileMode {
	return permissions.Perm() | directory.Mode()&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky)
}
