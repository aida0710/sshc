//go:build unix

package filelock

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sshc/internal/platform/nofollow"
	"syscall"

	"golang.org/x/sys/unix"
)

var afterLockDirectoryOpen func()

// tryAcquire は flock(LOCK_EX|LOCK_NB) を使う。open file description ごとに効くので、
// 同じプロセスが開き直した 2 本目でも、別プロセスと同じように弾かれる。
func tryAcquire(path string) (func() error, error) {
	directory := filepath.Dir(path)
	parent, err := openOrCreateLockDirectory(directory)
	if err != nil {
		return nil, err
	}
	closeParent := true
	defer func() {
		if closeParent {
			_ = parent.Close()
		}
	}()
	if afterLockDirectoryOpen != nil {
		afterLockDirectoryOpen()
	}
	// The directory descriptor is the lock identity. Resolve and create
	// the file relative to it, so renaming or replacing the pathname after the
	// directory check cannot redirect this acquisition to another inode.
	descriptor, err := openOrCreateLockFile(int(parent.Fd()), filepath.Base(path))
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(descriptor), path)
	// 既にあるファイルには OpenFile の perm が効かない。開いた fd 越しに直すので、
	// パスを取り違える隙が無い。
	if err := file.Chmod(0o600); err != nil {
		return nil, errors.Join(err, file.Close())
	}
	if lockErr := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); lockErr != nil {
		closeErr := file.Close()
		if errors.Is(lockErr, syscall.EWOULDBLOCK) {
			lockErr = ErrHeld
		}
		return nil, errors.Join(lockErr, closeErr)
	}
	lockedDescriptor := int(file.Fd())
	closeParent = false
	return newReleaseWithDirectory(file, parent,
		func() error { return syscall.Flock(lockedDescriptor, syscall.LOCK_UN) }), nil
}

// openOrCreateLockFile は directory の中の name を開く。無ければ作る。
//
// O_CREAT だけで開くと、macOS の openat は、無いファイルを同時に開いて作り負けた側に ENOENT を
// 返す。O_EXCL を付けた作成は、作り負けた側に EEXIST を返すと決まっている。そこで「有るものを
// 開く」と「無いものを作る」を分け、作り負けたら相手が作ったファイルを開き直す。
// 開き直すのは、開くときに無かったファイルが作るときには有った場合だけである。そのファイルを
// 誰かが消さないかぎり、次は開ける。
func openOrCreateLockFile(directory int, name string) (int, error) {
	const existing = unix.O_RDWR | unix.O_CLOEXEC | unix.O_NOFOLLOW
	for {
		descriptor, err := unix.Openat(directory, name, existing, 0)
		if !errors.Is(err, unix.ENOENT) {
			return descriptor, err
		}
		descriptor, err = unix.Openat(directory, name, existing|unix.O_CREAT|unix.O_EXCL, 0o600)
		if !errors.Is(err, unix.EEXIST) {
			return descriptor, err
		}
	}
}

// openOrCreateLockDirectory は lock file の親を symlink をたどらずに開く。歩き方は
// ワークスペースの他の非公開ディレクトリと同じで、途中の symlink や通常ファイルは
// ロックファイルの置き場所として信用しない。
func openOrCreateLockDirectory(path string) (*os.File, error) {
	directory, err := nofollow.OpenOrCreateDirectory(path, 0o700)
	if errors.Is(err, nofollow.ErrSymlinkPath) || errors.Is(err, unix.ENOTDIR) {
		return nil, fmt.Errorf("%w: %s", ErrUnsafeDirectory, path)
	}
	return directory, err
}
