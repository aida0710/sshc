package terminal

import (
	"errors"
	"os"
	"time"

	"golang.org/x/sys/unix"
)

// ErrShellEnded は、引き継ごうとした PTY のシェルが、もう終わっていることを表す。
var ErrShellEnded = errors.New("terminal: the shell of the pseudo terminal has ended")

// AdoptShell は、前のエンジンが起動したシェルを、その PTY の親側 file から引き継ぐ。file は nonblocking で開いて
// あること。大きさは PTY が覚えているものを返す。
//
// シェルの PID は、PTY のセッションの先頭である。シェルが終わった PTY はセッションを持たない（ENOTTY）。
func AdoptShell(file *os.File) (HandoverProcess, Size, error) {
	process := &unixProcess{file: file}
	shell, err := process.sessionLeader()
	if err != nil {
		return nil, Size{}, errors.Join(ErrShellEnded, err)
	}
	process.shell = shell
	process.ownsShell = func() bool {
		leader, err := process.sessionLeader()
		return err == nil && leader == shell
	}
	// 子ではないので、終わり方は分からない。
	process.wait = func() ExitInfo { return ExitInfo{Code: ExitCodeUnknown, At: time.Now()} }

	var window *unix.Winsize
	if err := process.BorrowTerminal(func(fd uintptr) (err error) {
		window, err = unix.IoctlGetWinsize(int(fd), unix.TIOCGWINSZ)
		return err
	}); err != nil {
		return nil, Size{}, err
	}
	size := Size{Cols: window.Col, Rows: window.Row}
	if !size.Valid() {
		size = DefaultSize()
	}
	return process, size, nil
}

func (p *unixProcess) sessionLeader() (leader int, err error) {
	err = p.BorrowTerminal(func(fd uintptr) (err error) {
		leader, err = unix.IoctlGetInt(int(fd), unix.TIOCGSID)
		return err
	})
	return leader, err
}
