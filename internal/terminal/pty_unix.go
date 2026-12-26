//go:build unix

package terminal

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

// UnixStarter は Unix の PTY を確保する。
type UnixStarter struct{}

func NewStarter() Starter { return UnixStarter{} }

func (UnixStarter) Start(ctx context.Context, command Command, size Size) (Process, error) {
	if command.Path == "" {
		return nil, errors.New("terminal: the program path is empty")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	child := exec.Command(command.Path, command.Arguments...)
	if command.Argv0 != "" {
		child.Args = append([]string{command.Argv0}, command.Arguments...)
	}
	child.Env = command.Env
	child.Dir = command.Dir
	// pty.StartWithSize と同じ手順を自分で踏むのは、シェルが起動してターミナルの設定を
	// 読む前に IUTF8 を立てるためである。
	file, tty, err := pty.Open()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tty.Close() }()
	if err := enableUTF8Input(tty); err != nil {
		_ = file.Close()
		return nil, err
	}
	if err := pty.Setsize(file, &pty.Winsize{Cols: size.Cols, Rows: size.Rows}); err != nil {
		_ = file.Close()
		return nil, err
	}
	if file, err = readableWithDeadline(file); err != nil {
		return nil, err
	}
	child.Stdin, child.Stdout, child.Stderr = tty, tty, tty
	child.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	if err := child.Start(); err != nil {
		_ = file.Close()
		return nil, err
	}
	return &unixProcess{
		file: file, shell: child.Process.Pid,
		ownsShell: func() bool { return true },
		wait:      func() ExitInfo { return waitForChild(child) },
	}, nil
}

// unixProcess は、PTY と、その中で動くシェルである。シェルは、このエンジンが起動したもの（Start）か、前のエンジンから
// 引き継いだもの（AdoptShell）である。
type unixProcess struct {
	file *os.File
	// shell は、シェルの PID である。シェルは自分のプロセスグループの先頭（Setsid）なので、グループの番号でもある。
	shell int
	// ownsShell は、shell が今もこの PTY のシェルを指すかを返す。引き継いだシェルは子ではなく、終わったあとの PID を
	// 別のプロセスが使いうるので、シグナルを送る前に確かめる。
	ownsShell func() bool
	// wait は、PTY を読み終えたあとで、シェルの終わり方を返す。
	wait func() ExitInfo
}

func (p *unixProcess) Read(b []byte) (int, error)  { return p.file.Read(b) }
func (p *unixProcess) Write(b []byte) (int, error) { return p.file.Write(b) }
func (p *unixProcess) WriteExact(ctx context.Context, b []byte) error {
	return writeExact(ctx, p.file, b)
}

func (p *unixProcess) Resize(size Size) error {
	return p.BorrowTerminal(func(fd uintptr) error {
		return unix.IoctlSetWinsize(int(fd), unix.TIOCSWINSZ, &unix.Winsize{Col: size.Cols, Row: size.Rows})
	})
}

// BorrowTerminal は、fd を SyscallConn から借りる。借りているあいだに Close が fd を閉じることは無い。
func (p *unixProcess) BorrowTerminal(use func(fd uintptr) error) error {
	connection, err := p.file.SyscallConn()
	if err != nil {
		return err
	}
	var useErr error
	if err := connection.Control(func(fd uintptr) { useErr = use(fd) }); err != nil {
		return err
	}
	return useErr
}

func (p *unixProcess) StopReading() error { return p.file.SetReadDeadline(time.Now()) }

// Hangup は、シェルのプロセスグループ全体へ SIGHUP を送る。
func (p *unixProcess) Hangup() error { return p.signalShell(syscall.SIGHUP) }

// ForceClose はシェルのプロセスグループへ SIGKILL を送り、PTY を解放する。
func (p *unixProcess) ForceClose() error {
	killErr := p.signalShell(syscall.SIGKILL)
	if err := p.file.Close(); err != nil && !errors.Is(err, os.ErrClosed) {
		return errors.Join(killErr, err)
	}
	return killErr
}

func (p *unixProcess) signalShell(signal syscall.Signal) error {
	if !p.ownsShell() {
		return nil
	}
	// グループが既に消えているのは失敗ではない。求めていた状態そのものである。
	if err := syscall.Kill(-p.shell, signal); err != nil && !errors.Is(err, syscall.ESRCH) {
		return err
	}
	return nil
}

func (p *unixProcess) Wait() ExitInfo { return p.wait() }

func waitForChild(child *exec.Cmd) ExitInfo {
	info := ExitInfo{At: time.Now()}
	err := child.Wait()
	if err == nil {
		return info
	}
	var exitError *exec.ExitError
	if !errors.As(err, &exitError) {
		info.Code = ExitCodeUnknown
		return info
	}
	info.Code = exitError.ExitCode()
	if status, ok := exitError.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		info.Signal = status.Signal().String()
	}
	return info
}

func (p *unixProcess) Close() error { return p.file.Close() }
