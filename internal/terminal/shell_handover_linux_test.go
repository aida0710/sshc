package terminal_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// heldTerminals は、systemd の代わりに PTY の親側を持ち続ける。
type heldTerminals struct {
	mutex  sync.Mutex
	files  map[string]*os.File
	refuse bool
}

func (h *heldTerminals) Keep(id string, shell terminal.HandoverProcess) error {
	if h.refuse {
		return errors.New("the store is full")
	}
	return shell.BorrowTerminal(func(fd uintptr) error {
		copied, err := unix.FcntlInt(fd, unix.F_DUPFD_CLOEXEC, 0)
		if err != nil {
			return err
		}
		h.mutex.Lock()
		defer h.mutex.Unlock()
		if h.files == nil {
			h.files = map[string]*os.File{}
		}
		h.files[id] = os.NewFile(uintptr(copied), id)
		return nil
	})
}

func (h *heldTerminals) Forget(id string) {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	if file := h.files[id]; file != nil {
		_ = file.Close()
		delete(h.files, id)
	}
}

func (h *heldTerminals) holds(id string) bool {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	return h.files[id] != nil
}

// received は、次のエンジンが受け取る fd を返す。預けた先は、渡したあとも自分の fd を持ち続ける。
func (h *heldTerminals) received(t *testing.T, id string) *os.File {
	t.Helper()
	h.mutex.Lock()
	defer h.mutex.Unlock()
	if h.files[id] == nil {
		t.Fatalf("no terminal is held for %s", id)
	}
	copied, err := unix.FcntlInt(h.files[id].Fd(), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := unix.SetNonblock(copied, true); err != nil {
		t.Fatal(err)
	}
	return os.NewFile(uintptr(copied), id)
}

func newKeepingRegistry(t *testing.T, held *heldTerminals) *terminal.Registry {
	t.Helper()
	registry := &terminal.Registry{
		Start:  terminal.NewStarter(),
		Limits: func() terminal.Limits { return terminal.Limits{MaxSessions: 8, Scrollback: terminal.MinScrollback} },
		Keeper: held,
	}
	t.Cleanup(func() {
		registry.ForceClose()
		_ = registry.Wait()
	})
	return registry
}

// openKeptShell は、sh のスクリプト scriptAndArguments[0] を、残りを引数にしてローカルのシェルとして開く。
func openKeptShell(t *testing.T, registry *terminal.Registry, scriptAndArguments ...string) *terminal.Session {
	t.Helper()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "sh", ShellProfile: "sh", Workspace: "field-work",
		Size: terminal.Size{Cols: 90, Rows: 20},
		Command: terminal.Command{
			Path: lookProgram(t, "sh"), Dir: "/", Env: []string{"PATH=" + os.Getenv("PATH"), "TERM=xterm"},
			Arguments: append([]string{"-c", scriptAndArguments[0], "sh"}, scriptAndArguments[1:]...),
		},
	})
	if err != nil {
		t.Fatalf("Open() = %v", err)
	}
	return session
}

func waitForOutput(t *testing.T, session *terminal.Session, wanted string) {
	t.Helper()
	if !testwait.ReachedWithin(realShellLimit, func() bool { return strings.Contains(string(snapshotOf(session)), wanted) }) {
		t.Fatalf("the output %q never had %q", snapshotOf(session), wanted)
	}
}

func handOverWithin(t *testing.T, registry *terminal.Registry) []terminal.KeptShell {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), realShellLimit)
	defer cancel()
	return registry.HandOver(ctx)
}

// throughJSON は、kept を、エンジンが渡すのと同じ形に書いて読み直す。
func throughJSON(t *testing.T, kept terminal.KeptShell) terminal.KeptShell {
	t.Helper()
	written, err := json.Marshal(kept)
	if err != nil {
		t.Fatal(err)
	}
	var read terminal.KeptShell
	if err := json.Unmarshal(written, &read); err != nil {
		t.Fatal(err)
	}
	return read
}

func adopt(t *testing.T, held *heldTerminals, kept terminal.KeptShell) (*terminal.Registry, *terminal.Session) {
	t.Helper()
	registry := newKeepingRegistry(t, held)
	process, size, err := terminal.AdoptShell(held.received(t, kept.ID))
	if err != nil {
		t.Fatalf("AdoptShell() = %v", err)
	}
	if kept.Size != size {
		t.Fatalf("the terminal remembers %+v, want %+v", size, kept.Size)
	}
	return registry, registry.Adopt(terminal.AdoptableShell{Kept: throughJSON(t, kept), Process: process})
}

func handOverOnly(t *testing.T, registry *terminal.Registry) terminal.KeptShell {
	t.Helper()
	kept := handOverWithin(t, registry)
	if len(kept) != 1 {
		t.Fatalf("HandOver() returned %d shells, want 1", len(kept))
	}
	return kept[0]
}

func writeLine(t *testing.T, session *terminal.Session, line string) {
	t.Helper()
	if _, err := session.Write([]byte(line + "\n")); err != nil {
		t.Fatalf("Write() = %v", err)
	}
}

func TestAHandedOverShellKeepsRunningThroughTheEndOfTheOldEngine(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `echo "pid $$"; read first; echo "first $first"; read second; echo "second $second pid $$"; read forever`)
	writeLine(t, session, "before")
	waitForOutput(t, session, "first before")
	pid := strings.Fields(strings.SplitN(string(snapshotOf(session)), "pid ", 2)[1])[0]
	before := session.View()

	kept := handOverOnly(t, old)
	old.BeginShutdown()
	old.ForceClose()
	if err := old.Wait(); err != nil {
		t.Fatalf("Wait() = %v", err)
	}
	_, adopted := adopt(t, held, kept)

	after := adopted.View()
	if after.ID != before.ID || after.Title != before.Title || after.Workspace != before.Workspace ||
		after.ShellProfile != before.ShellProfile || !after.Started.Equal(before.Started) || after.State != terminal.StateConnected {
		t.Errorf("the adopted session is %+v, want %+v", after, before)
	}
	// 画面は、受け取った位置からつなぎ直す。そこからは、続きだけが届く。
	replay, stream, ok := adopted.AttachFrom(kept.Written)
	if !ok || len(replay.Data) != 0 || replay.Truncated {
		t.Fatalf("AttachFrom(%d) = %+v, %v; want nothing new", kept.Written, replay, ok)
	}
	adopted.Detach(stream)
	writeLine(t, adopted, "after")
	waitForOutput(t, adopted, "second after pid "+pid)
	if !strings.Contains(string(snapshotOf(adopted)), "first before") {
		t.Error("the output from before the handover is gone")
	}
}

func TestOutputWrittenBetweenTheTwoEnginesReachesTheNextOne(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	gate, written := filepath.Join(t.TempDir(), "gate"), filepath.Join(t.TempDir(), "written")
	session := openKeptShell(t, old, `echo ready; until [ -e "$1" ]; do sleep 0.01; done; echo between; : > "$2"; read forever`, gate, written)
	waitForOutput(t, session, "ready")

	kept := handOverOnly(t, old)
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	testwait.UntilWithin(t, realShellLimit, func() bool { _, err := os.Stat(written); return err == nil })
	_, adopted := adopt(t, held, kept)
	waitForOutput(t, adopted, "between")
}

func TestAnAdoptedSessionShowsTheSameScreenAfterItsBufferOverflowed(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `printf '\033[31mtop\033[0m\n'; i=0; while [ $i -lt 1500 ]; do echo "line number $i"; i=$((i+1)); done; echo finished; read forever`)
	waitForOutput(t, session, "finished")
	before, stream, _ := session.AttachFrom(0)
	session.Detach(stream)
	if !before.Truncated || before.Screen == "" {
		t.Fatalf("the buffer did not overflow: %+v", before.RingRead)
	}

	_, adopted := adopt(t, held, handOverOnly(t, old))
	after, stream, ok := adopted.AttachFrom(0)
	if !ok {
		t.Fatal("AttachFrom(0) was refused")
	}
	adopted.Detach(stream)
	if after.Screen != before.Screen || string(after.Data) != string(before.Data) || !reflect.DeepEqual(after.Sizes, before.Sizes) {
		t.Errorf("the adopted session replays from %d to %d, want the same as before, from %d to %d", after.Start, after.Next, before.Start, before.Next)
	}
}

func TestAShellOfAnEngineThatWasKilledIsAdoptedWithAnEmptyScreenAndRedraws(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `trap 'echo "size $(stty size)"' WINCH; echo ready; while :; do read answer; done`)
	waitForOutput(t, session, "ready")
	recorded := old.KeptShells()
	if len(recorded) != 1 {
		t.Fatalf("KeptShells() returned %d shells, want 1", len(recorded))
	}
	seen, before := recorded[0].Written, session.View()
	// 強制終了したエンジンは、記録のほかに何も残さない。読むのをやめさせて、それを真似る。
	handOverOnly(t, old)

	_, adopted := adopt(t, held, recorded[0])
	for _, cursor := range []uint64{0, seen, seen + 1<<30} {
		replay, stream, ok := adopted.AttachFrom(cursor)
		if !ok || !replay.Truncated {
			t.Fatalf("AttachFrom(%d) = %+v, %v; want a fresh screen", cursor, replay.RingRead, ok)
		}
		adopted.Detach(stream)
	}
	if !testwait.ReachedWithin(realShellLimit, func() bool { return strings.Contains(string(snapshotOf(adopted)), "size 20 90") }) {
		t.Fatalf("the program never redrew at its own size: %q", snapshotOf(adopted))
	}
	if after := adopted.View(); after.Title != before.Title || after.Workspace != before.Workspace {
		t.Errorf("the adopted session is %+v, want %+v", after, before)
	}
}

func TestAShellWithoutARecordIsAdoptedUnderTheNameOfItsProgram(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `echo ready; read forever`)
	waitForOutput(t, session, "ready")
	kept := handOverOnly(t, old)

	_, adopted := adopt(t, held, terminal.KeptShell{ID: kept.ID, Size: kept.Size, EndsLog: true})
	if view := adopted.View(); view.Title == "" || view.Started.IsZero() || view.State != terminal.StateConnected {
		t.Errorf("the adopted session is %+v", view)
	}
}

func TestClosingAnAdoptedSessionEndsItsShellAndLetsGoOfTheTerminal(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `trap '' HUP; echo "pid $$"; while :; do sleep 0.05; done`)
	waitForOutput(t, session, "pid ")
	pid, err := strconv.Atoi(strings.TrimSpace(strings.SplitN(string(snapshotOf(session)), "pid ", 2)[1]))
	if err != nil {
		t.Fatal(err)
	}
	registry, adopted := adopt(t, held, handOverOnly(t, old))
	if err := registry.Close(adopted.ID()); err != nil {
		t.Fatalf("Close() = %v", err)
	}
	testwait.UntilWithin(t, realShellLimit, func() bool { return !held.holds(adopted.ID()) })
	// このテストのプロセスの子なので、終わっていれば回収できる。
	var status syscall.WaitStatus
	testwait.UntilWithin(t, realShellLimit, func() bool { ended, _ := syscall.Wait4(pid, &status, syscall.WNOHANG, nil); return ended == pid })
	if status.Signal() != syscall.SIGKILL {
		t.Errorf("the shell ended with %v, want SIGKILL", status.Signal())
	}
}

func TestAnAdoptedSessionEndsWhenItsShellEnds(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `echo ready; read line; exit 3`)
	waitForOutput(t, session, "ready")
	_, adopted := adopt(t, held, handOverOnly(t, old))
	writeLine(t, adopted, "leave")
	testwait.UntilWithin(t, realShellLimit, func() bool { return adopted.Exit() != nil })
	if exit := adopted.Exit(); exit.Code != terminal.ExitCodeUnknown {
		t.Errorf("Exit() = %+v; want an unknown code, because the shell is not this engine's child", exit)
	}
	if held.holds(adopted.ID()) {
		t.Error("the terminal of the ended shell is still held")
	}
}

func TestATerminalWhoseShellHasEndedIsNotAdopted(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `echo ready; read line`)
	waitForOutput(t, session, "ready")
	received := held.received(t, session.ID())
	defer received.Close()
	writeLine(t, session, "leave")
	testwait.UntilWithin(t, realShellLimit, func() bool { return session.Exit() != nil })
	if _, _, err := terminal.AdoptShell(received); !errors.Is(err, terminal.ErrShellEnded) {
		t.Errorf("AdoptShell() = %v, want %v", err, terminal.ErrShellEnded)
	}
	if kept := handOverWithin(t, old); len(kept) != 0 {
		t.Errorf("HandOver() returned the ended shell: %+v", kept)
	}
}

func TestOnlyShellsWhoseTerminalIsHeldAreHandedOver(t *testing.T) {
	held := &heldTerminals{refuse: true}
	old := newKeepingRegistry(t, held)
	refused := openKeptShell(t, old, `echo ready; read forever`)
	waitForOutput(t, refused, "ready")
	held.refuse = false
	closed := openKeptShell(t, old, `echo ready; read forever`)
	waitForOutput(t, closed, "ready")
	if err := old.CloseWithUndo(closed.ID()); err != nil {
		t.Fatalf("CloseWithUndo() = %v", err)
	}
	ssh, _ := newFastRegistry()
	ssh.Keeper = held
	openStubborn(t, ssh, newStubbornProcess(true))
	staying := openKeptShell(t, old, `echo ready; read forever`)

	if ids := append(old.KeptShellIDs(), ssh.KeptShellIDs()...); !slices.Equal(ids, []string{staying.ID()}) {
		t.Errorf("KeptShellIDs() = %q, want only the held and open shell %q", ids, staying.ID())
	}
	if err := old.Close(staying.ID()); err != nil {
		t.Fatalf("Close() = %v", err)
	}
	if kept := append(handOverWithin(t, old), handOverWithin(t, ssh)...); len(kept) != 0 {
		t.Errorf("HandOver() returned %+v, want nothing", kept)
	}
	old.BeginShutdown()
	testwait.UntilWithin(t, realShellLimit, func() bool { return refused.Exit() != nil && closed.Exit() != nil })
	ssh.ForceClose()
	_ = ssh.Wait()
}

func TestTheLogContinuesInANewFileUnlessItHidesSecrets(t *testing.T) {
	for _, secrets := range [][]string{nil, {"tide-table"}} {
		held := &heldTerminals{}
		old := newKeepingRegistry(t, held)
		first, second := &recordedLog{}, &recordedLog{}
		old.OpenLog = func(terminal.LogTarget) (terminal.OutputLog, error) { return first, nil }
		session := openKeptShell(t, old, `echo ready; read line; echo "got $line"; read forever`)
		waitForOutput(t, session, "ready")
		session.HideInLog(secrets)
		kept := handOverOnly(t, old)
		if !first.isClosed() {
			t.Fatal("the old engine left its log open")
		}

		next := newKeepingRegistry(t, held)
		opened := 0
		next.OpenLog = func(target terminal.LogTarget) (terminal.OutputLog, error) {
			opened++
			if !target.Started.After(session.View().Started) {
				t.Errorf("the new log is named after %v, when the first one was opened", target.Started)
			}
			return second, nil
		}
		process, _, err := terminal.AdoptShell(held.received(t, kept.ID))
		if err != nil {
			t.Fatal(err)
		}
		adopted := next.Adopt(terminal.AdoptableShell{Kept: throughJSON(t, kept), Process: process})
		writeLine(t, adopted, "more")
		waitForOutput(t, adopted, "got more")
		if len(secrets) > 0 {
			if opened != 0 {
				t.Error("the next engine kept logging a session whose secrets it cannot hide")
			}
			continue
		}
		testwait.UntilWithin(t, realShellLimit, func() bool { return strings.Contains(second.output(), "got more") })
		if strings.Contains(second.output(), "ready") {
			t.Error("the new log repeats what the first one holds")
		}
	}
}

func TestWhatTheProgramReportedSurvivesTheHandover(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	report := `\033]7501;state=blocked:app=tide:title=UmV2aWV3aW5n:progress=0\033\\\033]9;the tide is in\033\\\033]7;file://localhost/usr\033\\\033[?1h\033[?1049hpanel`
	// set -m は、プログラムをシェルと別のプロセスグループで前面に出す。シェルと同じグループの報告は、プログラムが
	// 終わったものとして消える。
	session := openKeptShell(t, old, `set -m; sh -c 'printf "$1"; read forever' sh "$1"`, report)
	waitForOutput(t, session, "panel")
	if err := session.Rename("tide watch"); err != nil {
		t.Fatal(err)
	}
	before := session.View()
	if before.MainProgramStatus == nil || before.LastNotification == nil {
		t.Fatalf("the engine did not read the report: %+v", before)
	}

	_, adopted := adopt(t, held, handOverOnly(t, old))
	after := adopted.View()
	if !sameJSON(t, after, before) {
		t.Errorf("the adopted session is\n%s\nwant\n%s", asJSON(t, after), asJSON(t, before))
	}
}

func asJSON(t *testing.T, value any) string {
	t.Helper()
	written, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return string(written)
}

// sameJSON は、時刻の単調時計の部分を除いて比べる。
func sameJSON(t *testing.T, left, right any) bool {
	t.Helper()
	return asJSON(t, left) == asJSON(t, right)
}

func TestAHandoverDoesNotWaitForeverForASessionThatKeepsReading(t *testing.T) {
	held := &heldTerminals{}
	old := newKeepingRegistry(t, held)
	session := openKeptShell(t, old, `echo ready; read forever`)
	waitForOutput(t, session, "ready")
	expired, cancel := context.WithDeadline(context.Background(), time.Unix(0, 0))
	defer cancel()
	// 期限がすでに過ぎていても、返すか返さないかのどちらかで、止まらない。
	_ = old.HandOver(expired)
}
