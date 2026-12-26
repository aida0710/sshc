package terminal

import (
	"os"

	"golang.org/x/sys/unix"
)

// readableWithDeadline は、file と同じ PTY を、nonblocking で読む File にして返し、file は閉じる。
//
// creack/pty は、大きさなどを決めるたびに File.Fd を呼ぶので、File は blocking に戻っている。blocking の Read は
// 期限（StopReading）でも Close でも止まらない。はじめから nonblocking の fd で作った File は、Fd を呼んでも戻らない。
func readableWithDeadline(file *os.File) (*os.File, error) {
	defer func() { _ = file.Close() }()
	fd, err := unix.FcntlInt(file.Fd(), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	if err := unix.SetNonblock(fd, true); err != nil {
		_ = unix.Close(fd)
		return nil, err
	}
	return os.NewFile(uintptr(fd), file.Name()), nil
}
