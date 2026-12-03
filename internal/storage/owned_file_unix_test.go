//go:build !windows

package storage

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

// グループかほかのユーザーが書けるファイルは読まない。持ち主だけが書けるなら、ほかの人が読めてもよい。
func TestReadOwnedFileRefusesAFileOthersCanWrite(t *testing.T) {
	t.Parallel()
	for _, mode := range []fs.FileMode{0o664, 0o646, 0o666, 0o620} {
		path := filepath.Join(t.TempDir(), "config")
		if err := os.WriteFile(path, []byte("Host mirage\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}

		if _, err := (OSFileSystem{}).ReadOwnedFile(path); !errors.Is(err, ErrBadOwnerOrPermissions) {
			t.Errorf("mode %#o: ReadOwnedFile = %v, want ErrBadOwnerOrPermissions", mode, err)
		}
	}
	for _, mode := range []fs.FileMode{0o600, 0o644, 0o400} {
		path := filepath.Join(t.TempDir(), "config")
		if err := os.WriteFile(path, []byte("Host mirage\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}

		if contents, err := (OSFileSystem{}).ReadOwnedFile(path); err != nil || string(contents) != "Host mirage\n" {
			t.Errorf("mode %#o: ReadOwnedFile = %q, %v, want the contents", mode, contents, err)
		}
	}
}

// 持ち主は、このユーザーか root でなければならない。別のユーザーのファイルは、そのユーザーが書き換えられる。
// テストの中では別のユーザーのファイルを作れないので、判断だけを確かめる。
func TestAFileOwnedByAnotherUserIsNotOwned(t *testing.T) {
	t.Parallel()
	const currentUser, anotherUser = 1000, 1001
	if isOwnedFile(anotherUser, 0o600, currentUser) {
		t.Error("a file another user owns was treated as this user's")
	}
	if !isOwnedFile(currentUser, 0o600, currentUser) || !isOwnedFile(0, 0o644, currentUser) {
		t.Error("a file this user or root owns was refused")
	}
}
