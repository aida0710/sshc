package shellhandover

import (
	"context"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"

	"sshc/internal/terminal"
)

// fakeSystemd は、知らせを受けるソケットである。
type fakeSystemd struct {
	t          *testing.T
	connection *net.UnixConn
	path       string
}

func newFakeSystemd(t *testing.T) *fakeSystemd {
	t.Helper()
	path := filepath.Join(t.TempDir(), "notify")
	connection, err := net.ListenUnixgram("unixgram", &net.UnixAddr{Name: path, Net: "unixgram"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	return &fakeSystemd{t: t, connection: connection, path: path}
}

// next は、次の知らせと、一緒に届いた fd を返す。fd が無ければ nil。
func (s *fakeSystemd) next() (string, *os.File) {
	s.t.Helper()
	message, rights := make([]byte, 4096), make([]byte, unix.CmsgSpace(4))
	_ = s.connection.SetReadDeadline(time.Now().Add(10 * time.Second))
	length, rightsLength, _, _, err := s.connection.ReadMsgUnix(message, rights)
	if err != nil {
		s.t.Fatal(err)
	}
	if rightsLength == 0 {
		return string(message[:length]), nil
	}
	control, err := unix.ParseSocketControlMessage(rights[:rightsLength])
	if err != nil {
		s.t.Fatal(err)
	}
	fds, err := unix.ParseUnixRights(&control[0])
	if err != nil || len(fds) != 1 || unix.SetNonblock(fds[0], true) != nil {
		s.t.Fatalf("received fds = %v, %v", fds, err)
	}
	file := os.NewFile(uintptr(fds[0]), "received")
	s.t.Cleanup(func() { _ = file.Close() })
	return string(message[:length]), file
}

func newTestHandover(t *testing.T, systemd *fakeSystemd) *Handover {
	t.Helper()
	notifier, err := newServiceNotifier(systemd.path)
	if err != nil {
		t.Fatal(err)
	}
	handover := &Handover{
		options:  Options{Logger: slog.New(slog.NewTextHandler(io.Discard, nil))},
		notifier: notifier, received: map[string]*os.File{},
	}
	if err := handover.storeNewState(); err != nil {
		t.Fatal(err)
	}
	return handover
}

// startShellOnTerminal は、新しい PTY でシェルを起動し、親側の、nonblocking の写しを返す。
func startShellOnTerminal(t *testing.T) (*os.File, *exec.Cmd) {
	t.Helper()
	command := exec.Command("sh", "-c", "read forever")
	terminalFile, err := pty.StartWithSize(command, &pty.Winsize{Cols: 91, Rows: 21})
	if err != nil {
		t.Fatal(err)
	}
	copied, err := unix.FcntlInt(terminalFile.Fd(), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil || unix.SetNonblock(copied, true) != nil {
		t.Fatal(err)
	}
	_ = terminalFile.Close()
	t.Cleanup(func() { _ = command.Process.Kill(); _ = command.Wait() })
	return os.NewFile(uintptr(copied), "terminal"), command
}

func TestAShellAndTheStateAreLeftWithSystemdUnderTheirNames(t *testing.T) {
	systemd := newFakeSystemd(t)
	handover := newTestHandover(t, systemd)
	message, state := systemd.next()
	if message != "FDSTORE=1\nFDNAME=state" {
		t.Fatalf("message = %q", message)
	}
	// 預けたあとに書いた様子も、預けた fd から読める。
	if err := handover.Record([]terminal.KeptShell{{ID: "a"}}); err != nil {
		t.Fatal(err)
	}
	if shells, err := readState(state); err != nil || len(shells) != 1 || shells[0].ID != "a" {
		t.Fatalf("the state left with systemd holds %+v, %v", shells, err)
	}

	file, _ := startShellOnTerminal(t)
	shell, _, err := terminal.AdoptShell(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := handover.Keep("a", shell); err != nil {
		t.Fatal(err)
	}
	message, kept := systemd.next()
	if message != "FDSTORE=1\nFDNAME=shell-a" || kept == nil {
		t.Fatalf("message = %q, fd = %v", message, kept)
	}
	if _, size, err := terminal.AdoptShell(kept); err != nil || size != (terminal.Size{Cols: 91, Rows: 21}) {
		t.Fatalf("the fd left with systemd is not the terminal: %+v, %v", size, err)
	}
	handover.Forget("a")
	if message, _ := systemd.next(); message != "FDSTOREREMOVE=1\nFDNAME=shell-a" {
		t.Fatalf("message = %q", message)
	}
}

func TestShellsComeBackInTheirOrderWithoutTheEndedOnesAndUnrecordedOnesComeLast(t *testing.T) {
	systemd := newFakeSystemd(t)
	handover := newTestHandover(t, systemd)
	systemd.next()
	if err := handover.Record([]terminal.KeptShell{{ID: "b", Title: "second"}, {ID: "ended"}, {ID: "never-kept"}, {ID: "a", Title: "first"}}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a", "b", "unrecorded"} {
		handover.received[id], _ = startShellOnTerminal(t)
	}
	endedFile, ended := startShellOnTerminal(t)
	_ = ended.Process.Kill()
	_ = ended.Wait()
	handover.received["ended"] = endedFile

	var ids []string
	shells := handover.Adoptable()
	for _, shell := range shells {
		ids = append(ids, shell.Kept.ID)
	}
	if !slices.Equal(ids, []string{"b", "a", "unrecorded"}) {
		t.Fatalf("shells = %v", ids)
	}
	if unrecorded := shells[2].Kept; !unrecorded.EndsLog || unrecorded.Size != (terminal.Size{Cols: 91, Rows: 21}) {
		t.Fatalf("the unrecorded shell = %+v, want its size from the terminal and no continued log", unrecorded)
	}
	if message, _ := systemd.next(); message != "FDSTOREREMOVE=1\nFDNAME=shell-ended" {
		t.Fatalf("the ended shell was not taken back: %q", message)
	}
}

func TestAnEngineThatTheUnitDidNotStartKeepsNoShells(t *testing.T) {
	options := Options{Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), IsRestarting: func(context.Context, string) bool { return false }}
	for _, test := range []struct{ name, keepsShells, startedPID string }{
		{"印の無い unit", "", strconv.Itoa(os.Getpid())},
		// サービスの中のターミナルで、手で起動した。
		{"サービスの中のほかのプロセス", "1", "1"},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv(KeepShellsVariable, test.keepsShells)
			t.Setenv("SYSTEMD_EXEC_PID", test.startedPID)
			if handover, err := Receive(options); handover != nil || err != nil {
				t.Fatalf("Receive() = %v, %v", handover, err)
			}
		})
	}
}

func TestOnlyTheOtherProcessesOfTheServiceAreEnded(t *testing.T) {
	child := exec.Command("sleep", "600")
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	directory := t.TempDir()
	below := filepath.Join(directory, "below")
	if err := os.Mkdir(below, 0o700); err != nil {
		t.Fatal(err)
	}
	for path, pid := range map[string]int{directory: os.Getpid(), below: child.Process.Pid} {
		if err := os.WriteFile(filepath.Join(path, "cgroup.procs"), []byte(strconv.Itoa(pid)+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	// 本物の cgroup と同じく、終わったプロセスは一覧から消える。
	ended := make(chan error, 1)
	go func() {
		err := child.Wait()
		_ = os.WriteFile(filepath.Join(below, "cgroup.procs"), nil, 0o600)
		ended <- err
	}()
	if count := (ownCgroup{directory: directory}).killOthers(); count != 1 {
		t.Fatalf("ended %d processes, want 1", count)
	}
	if err := <-ended; err == nil || !strings.Contains(err.Error(), "killed") {
		t.Fatalf("the other process ended with %v", err)
	}
}

func TestTheCgroupOfTheServiceIsFoundInBothLayouts(t *testing.T) {
	for line, want := range map[string]string{
		"0::/user.slice/app.slice/sshc.service":              "/sys/fs/cgroup/user.slice/app.slice/sshc.service",
		"1:name=systemd:/user.slice/app.slice/sshc.service":  "/sys/fs/cgroup/systemd/user.slice/app.slice/sshc.service",
		"4:memory:/user.slice/app.slice/sshc.service":        "",
		"12:cpu,cpuacct:/user.slice/app.slice/other.service": "",
	} {
		if got, ok := cgroupDirectory(line); got != want || ok != (want != "") {
			t.Errorf("cgroupDirectory(%q) = %q, %v; want %q", line, got, ok, want)
		}
	}
}
