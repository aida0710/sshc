// Package shellhandover は、systemd のサービスで動く sshc エンジンが、ローカルのシェルを次のエンジンへ渡す窓口である。
//
// systemd は、サービスのプロセスから預かった fd を、サービスが完全に止まるまで持ち続け、次に起動したプロセスに渡す
// （fd store、sd_pid_notify_with_fds(3)）。ここへ、シェルの PTY の親側と、セッションの様子を書いた memfd（state_linux.go）を
// 預ける。どちらもメモリの中だけにあり、ディスクには書かない。
//
// シェルを残すのは、unit の KillMode が process のときだけである。ほかの KillMode では、起動し直すたびに systemd が
// シェルを止める。以前の形の unit や手書きの unit と見分けるため、sshc が書く unit は KeepShellsVariable を付ける。
package shellhandover

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"

	"sshc/internal/terminal"
)

// KeepShellsVariable は、シェルを残せる unit が、エンジンに渡す環境変数である。値は 1。
const KeepShellsVariable = "SSHC_KEEP_SHELLS"

const (
	// listenFDsStart は、systemd が渡す最初の fd の番号である（sd_listen_fds(3)）。
	listenFDsStart = 3
	// stateName と shellNamePrefix は、預ける fd に付ける名前（FDNAME）である。シェルの名前には、セッションの ID が続く。
	stateName       = "state"
	shellNamePrefix = "shell-"
	// restartQuestionLimit は、起動し直す途中かを systemd に尋ねて待つ上限である。答えは十数ミリ秒で届く。止まる処理を
	// 待たせないよう、答えが無ければ、起動し直さないものとして進む。
	restartQuestionLimit = 2 * time.Second
)

// serviceVariables は、systemd がエンジンに渡す環境変数である。エンジンだけに宛てたもので、シェルやほかの子に継がせると、
// 中のプログラムがサービスのプロセスのように振る舞う。
var serviceVariables = []string{
	KeepShellsVariable, "NOTIFY_SOCKET", "FDSTORE",
	"LISTEN_PID", "LISTEN_PIDFDID", "LISTEN_FDS", "LISTEN_FDNAMES",
}

// Options は、Handover が外に頼むものである。
type Options struct {
	Logger *slog.Logger
	// IsRestarting は、systemd が unit を起動し直している途中かを返す。
	IsRestarting func(ctx context.Context, unit string) bool
}

// Handover は、シェルを預け、受け取る。
type Handover struct {
	options  Options
	notifier *serviceNotifier
	cgroup   ownCgroup
	state    *os.File
	// received は、前のエンジンが預けた PTY を、セッションの ID ごとに持つ。Adoptable が引き取る。
	received map[string]*os.File
}

// Receive は、systemd が渡した環境と fd を受け取る。シェルを残せる unit で動いていなければ nil を返す。環境変数は、子に
// 継がせないよう、このプロセスから消す。
//
// systemd に何も預けられないときも、Handover を返す。この unit では、止まるときに残ったプロセスを止めるのは、エンジンの
// 役目だからである（EndLeftovers）。
func Receive(options Options) (*Handover, error) {
	if os.Getenv(KeepShellsVariable) != "1" || !startedBySystemd() {
		return nil, nil
	}
	socket := os.Getenv("NOTIFY_SOCKET")
	passed := passedFiles()
	for _, name := range serviceVariables {
		_ = os.Unsetenv(name)
	}
	cgroup, err := findOwnCgroup()
	if err != nil {
		for _, file := range passed {
			_ = file.Close()
		}
		return nil, err
	}
	handover := &Handover{options: options, cgroup: cgroup, received: map[string]*os.File{}}
	if handover.notifier, err = newServiceNotifier(socket); err != nil {
		handover.warnShellsWillEnd(err)
	}
	for name, file := range passed {
		id, isShell := strings.CutPrefix(name, shellNamePrefix)
		switch {
		case isShell:
			handover.received[id] = file
		case name == stateName:
			handover.state = file
		default:
			_ = file.Close()
		}
	}
	if handover.state != nil {
		return handover, nil
	}
	// 何も渡されなければ、unit は一度完全に止まっている。残っているプロセスは、もう誰も使えない。
	if len(handover.received) == 0 {
		handover.EndLeftovers()
	}
	if err := handover.storeNewState(); err != nil {
		handover.warnShellsWillEnd(err)
	}
	return handover, nil
}

func (h *Handover) warnShellsWillEnd(err error) {
	h.options.Logger.Warn("local shells will end when the engine restarts", "error", err)
}

// startedBySystemd は、このプロセスが、systemd がサービスとして起動したものかを返す。サービスの中のターミナルで手で起動した
// エンジンも、サービスと同じ cgroup にいる。見分けないと、残ったプロセスを止めるときに、そのサービスごと止めてしまう。
// SYSTEMD_EXEC_PID を付けない systemd（247 まで）では、unit の環境変数だけで見分ける。
func startedBySystemd() bool {
	started := os.Getenv("SYSTEMD_EXEC_PID")
	return started == "" || started == strconv.Itoa(os.Getpid())
}

// passedFiles は、systemd が渡した fd を、名前ごとに返す。どれも、子に継がせず、期限の付けられる形にする。
func passedFiles() map[string]*os.File {
	files := map[string]*os.File{}
	if os.Getenv("LISTEN_PID") != strconv.Itoa(os.Getpid()) {
		return files
	}
	count, err := strconv.Atoi(os.Getenv("LISTEN_FDS"))
	if err != nil {
		return files
	}
	names := strings.Split(os.Getenv("LISTEN_FDNAMES"), ":")
	for index := range count {
		fd := listenFDsStart + index
		unix.CloseOnExec(fd)
		if index >= len(names) || files[names[index]] != nil || unix.SetNonblock(fd, true) != nil {
			_ = unix.Close(fd)
			continue
		}
		files[names[index]] = os.NewFile(uintptr(fd), names[index])
	}
	return files
}

func (h *Handover) storeNewState() error {
	state, err := newStateFile()
	if err != nil {
		return err
	}
	h.state = state
	return borrow(state, func(fd uintptr) error { return h.notifier.store(stateName, int(fd)) })
}

func borrow(file *os.File, use func(fd uintptr) error) error {
	connection, err := file.SyscallConn()
	if err != nil {
		return err
	}
	var useErr error
	if err := connection.Control(func(fd uintptr) { useErr = use(fd) }); err != nil {
		return err
	}
	return useErr
}

// Keep は、シェルの PTY を systemd に預ける。
func (h *Handover) Keep(sessionID string, shell terminal.HandoverProcess) error {
	err := shell.BorrowTerminal(func(fd uintptr) error { return h.notifier.store(shellNamePrefix+sessionID, int(fd)) })
	if err != nil {
		h.options.Logger.Warn("this terminal will end when the engine restarts", "session", sessionID, "error", err)
	}
	return err
}

// Forget は、終わったシェルの PTY を systemd から引き取る。引き取るまで、systemd は PTY の親側を持ち続けるので、裏に
// 残ったプログラムに、ターミナルが閉じたことが伝わらない。
func (h *Handover) Forget(sessionID string) {
	if err := h.notifier.remove(shellNamePrefix + sessionID); err != nil {
		h.options.Logger.Warn("could not take a closed terminal back from systemd", "session", sessionID, "error", err)
	}
}

// Adoptable は、前のエンジンから受け取ったシェルを、前のエンジンの一覧の順に返す。もう終わっているシェルは返さずに
// 引き取る。一覧に無いシェル（記録を書く前に強制終了した、形式の番号が違う）は、分かることだけで続けるよう最後に並べる。
func (h *Handover) Adoptable() []terminal.AdoptableShell {
	if len(h.received) == 0 {
		return nil
	}
	recorded, err := readState(h.state)
	if err != nil {
		h.options.Logger.Warn("the previous engine left no readable record of its terminals", "error", err)
	}
	var shells []terminal.AdoptableShell
	for _, kept := range recorded {
		if shell, ok := h.adoptable(kept); ok {
			shells = append(shells, shell)
		}
	}
	for id := range h.received {
		// ログに出さない値を持っていたかが分からないので、ログは続けない。
		if shell, ok := h.adoptable(terminal.KeptShell{ID: id, EndsLog: true}); ok {
			shells = append(shells, shell)
		}
	}
	return shells
}

func (h *Handover) adoptable(kept terminal.KeptShell) (terminal.AdoptableShell, bool) {
	file := h.received[kept.ID]
	if file == nil {
		return terminal.AdoptableShell{}, false
	}
	delete(h.received, kept.ID)
	process, size, err := terminal.AdoptShell(file)
	if err != nil {
		if !errors.Is(err, terminal.ErrShellEnded) {
			h.options.Logger.Warn("could not take over a terminal", "session", kept.ID, "error", err)
		}
		_ = file.Close()
		h.Forget(kept.ID)
		return terminal.AdoptableShell{}, false
	}
	kept.Size = size
	return terminal.AdoptableShell{Kept: kept, Process: process}, true
}

// Record は、次のエンジンが読むセッションの様子を書き直す。
func (h *Handover) Record(shells []terminal.KeptShell) error {
	if h.state == nil {
		return nil
	}
	return writeState(h.state, shells)
}

// IsRestarting は、systemd がこのサービスを起動し直している途中かを返す。確かめられなければ false を返す。
func (h *Handover) IsRestarting() bool {
	ctx, cancel := context.WithTimeout(context.Background(), restartQuestionLimit)
	defer cancel()
	return h.options.IsRestarting(ctx, h.cgroup.unit)
}

// EndLeftovers は、このサービスに残っている、エンジンのほかのプロセスを止める。KillMode=process の unit では、サービスが
// 止まっても systemd は残ったプロセスを止めない。
func (h *Handover) EndLeftovers() {
	if ended := h.cgroup.killOthers(); ended > 0 {
		h.options.Logger.Info("ended the processes left in the service", "processes", ended)
	}
}
