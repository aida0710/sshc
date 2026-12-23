package httpserver

import (
	"os"
	"sync/atomic"

	"sshc/internal/storage"
)

// fillableDisk は、空き容量を無くせる FileSystem である。空き容量が無いあいだも、読み込みと削除はできる。
//
// 埋め込むのは interface なので、実装だけが持つ WriteAtomic は現れない。書き込みは、一時ファイルを Rename で
// 公開する順に必ず進み、Rename を断れば止まる。
type fillableDisk struct {
	storage.FileSystem
	full atomic.Bool
}

func newFillableDisk() *fillableDisk { return &fillableDisk{FileSystem: storage.OSFileSystem{}} }

// setFull は、これからの書き込みを空き容量不足で断るかを決める。
func (disk *fillableDisk) setFull(full bool) { disk.full.Store(full) }

func (disk *fillableDisk) Rename(oldPath, newPath string) error {
	if disk.full.Load() {
		return &os.LinkError{Op: "rename", Old: oldPath, New: newPath, Err: errDiskFull}
	}
	return disk.FileSystem.Rename(oldPath, newPath)
}
