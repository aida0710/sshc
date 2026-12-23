package app

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"sshc/internal/handoff"
	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
	"sshc/internal/testwait"
)

type stuckProcess struct {
	release chan struct{}
	forced  atomic.Bool
	once    sync.Once
}

func newStuckProcess() *stuckProcess { return &stuckProcess{release: make(chan struct{})} }

func (p *stuckProcess) Read([]byte) (int, error) {
	<-p.release
	return 0, errors.New("closed")
}
func (p *stuckProcess) Write(b []byte) (int, error) { return len(b), nil }
func (p *stuckProcess) Resize(terminal.Size) error  { return nil }

func (p *stuckProcess) Hangup() error { <-p.release; return nil }

func (p *stuckProcess) Wait() terminal.ExitInfo { <-p.release; return terminal.ExitInfo{Code: -1} }
func (p *stuckProcess) Close() error            { return nil }

func (p *stuckProcess) ForceClose() error {
	p.forced.Store(true)
	p.once.Do(func() { close(p.release) })
	return nil
}

func testDependencies(t *testing.T) Dependencies {
	t.Helper()
	return Dependencies{
		Home:              t.TempDir(),
		Random:            bytes.NewReader(bytes.Repeat([]byte{0x31}, 512)),
		Listen:            net.Listen,
		UI:                fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}},
		Logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		Owner:             handoff.OwnerEngine,
		PID:               4242,
		ShutdownTimeout:   40 * time.Millisecond,
		DockerEnvironment: environmentWithoutDocker,
	}
}

// environmentWithoutDocker は、VPN の docker を探す PATH を空にする。Run は起動時に
// 前の engine が残した VPN のコンテナを片付けようとして docker を呼ぶ。テストを動かす
// マシンの docker に問い合わせず、結果と所要時間をそのマシンの Docker に左右させない。
func environmentWithoutDocker(context.Context) ([]string, error) {
	return []string{"PATH="}, nil
}

func TestUnwindForcesABlockedTerminalAtTheDeadline(t *testing.T) {
	dependencies := testDependencies(t)
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() { served <- built.server.Serve() }()

	process := newStuckProcess()
	if _, err := built.terminals.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "unreachable",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	}); err != nil {
		t.Fatal(err)
	}

	unwound := make(chan error, 1)
	started := time.Now()
	go func() { unwound <- built.unwind(dependencies) }()

	select {
	case err := <-unwound:
		if err != nil {
			t.Fatalf("unwind = %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("unwind never returned; the deadline did not force the blocked terminal")
	}
	if !process.forced.Load() {
		t.Fatal("the blocked terminal was never forced")
	}
	if elapsed := time.Since(started); elapsed < dependencies.ShutdownTimeout {
		t.Fatalf("unwind returned in %v, before its own %v deadline", elapsed, dependencies.ShutdownTimeout)
	}
	if err := <-served; err != nil {
		t.Fatalf("Serve = %v", err)
	}
}

// 止まる処理が終わらない間は、handoff が無くなっても、CLI が残っているエンジンを見つけられる。
func TestTheEngineIsMarkedAsStoppingUntilItsShutdownFinishes(t *testing.T) {
	dependencies := testDependencies(t)
	// 期限の強制終了ではなく、このテストが process を放すところで止まり終わるようにする。
	dependencies.ShutdownTimeout = time.Hour
	stateDir := stateDirOf(t, dependencies.Home)
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = built.server.Serve() }()
	process := newStuckProcess()
	if _, err := built.terminals.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "unreachable",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	}); err != nil {
		t.Fatal(err)
	}

	unwound := make(chan error, 1)
	go func() { unwound <- built.unwind(dependencies) }()
	testwait.Until(t, func() bool {
		_, err := handoff.Read(stateDir)
		return errors.Is(err, os.ErrNotExist)
	})
	if pid, stopping := handoff.StoppingPID(stateDir); !stopping || pid != dependencies.PID {
		t.Errorf("StoppingPID() = %d, %t while the engine is stopping; want %d, true", pid, stopping, dependencies.PID)
	}

	_ = process.ForceClose()
	if err := <-unwound; err != nil {
		t.Fatalf("unwind = %v", err)
	}
	if pid, stopping := handoff.StoppingPID(stateDir); stopping {
		t.Errorf("the engine that finished stopping is still marked with pid %d", pid)
	}
}

// 止まる処理の途中で強制終了したエンジンの印を、次のエンジンが引き継がない。
func TestStartingAnEngineClearsTheMarkOfAnEngineKilledWhileStopping(t *testing.T) {
	dependencies := testDependencies(t)
	stateDir := stateDirOf(t, dependencies.Home)
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := handoff.MarkStopping(stateDir, 4321); err != nil {
		t.Fatal(err)
	}
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() { served <- built.server.Serve() }()
	if pid, stopping := handoff.StoppingPID(stateDir); stopping {
		t.Errorf("a running engine is marked as stopping with pid %d", pid)
	}
	if err := built.unwind(dependencies); err != nil {
		t.Fatal(err)
	}
	<-served
}

func TestUnwindContinuesAfterAFailedHandoffRemoval(t *testing.T) {
	dependencies := testDependencies(t)
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() { served <- built.server.Serve() }()

	if err := handoff.Remove(stateDirOf(t, dependencies.Home), built.document.Secret); err != nil {
		t.Fatal(err)
	}

	if err := built.unwind(dependencies); err != nil {
		t.Fatalf("unwind = %v", err)
	}
	if err := <-served; err != nil {
		t.Fatalf("Serve = %v", err)
	}
}

func TestUnwindCancelsAndJoinsAutoSyncBeforeReturning(t *testing.T) {
	dependencies := testDependencies(t)
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() { served <- built.server.Serve() }()

	autoContext, cancel := context.WithCancel(context.Background())
	built.autoCancel = cancel
	built.autoDone = make(chan struct{})
	release := make(chan struct{})
	go func() {
		<-autoContext.Done()
		<-release
		close(built.autoDone)
	}()

	unwound := make(chan error, 1)
	go func() { unwound <- built.unwind(dependencies) }()
	select {
	case err := <-unwound:
		t.Fatalf("unwind returned before AutoSync joined: %v", err)
	case <-time.After(20 * time.Millisecond):
	}
	close(release)
	if err := <-unwound; err != nil {
		t.Fatalf("unwind = %v", err)
	}
	if err := <-served; err != nil {
		t.Fatalf("Serve = %v", err)
	}
}

func TestStoppingRefusesValidMutationsAfterSecurityHasAcceptedThem(t *testing.T) {
	dependencies := testDependencies(t)
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() { served <- built.server.Serve() }()
	t.Cleanup(func() {
		built.server.BeginShutdown()
		_ = built.server.Wait()
		<-served
	})

	base := built.server.URL()
	client := &http.Client{Timeout: 5 * time.Second}
	post := func(t *testing.T, valid bool) int {
		t.Helper()
		request, err := http.NewRequest(http.MethodPost, base+"/api/v1/session/bootstrap", nil)
		if err != nil {
			t.Fatal(err)
		}
		if valid {
			request.Header.Set("Origin", base)
			request.Header.Set("Sec-Fetch-Site", "same-origin")
		}
		response, err := client.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		return response.StatusCode
	}

	if status := post(t, true); status == http.StatusServiceUnavailable {
		t.Fatal("a mutation was refused as stopping before stopping began")
	}

	built.server.BeginStopping()

	if status := post(t, true); status != http.StatusServiceUnavailable {
		t.Fatalf("valid mutation during stopping = %d, want %d", status, http.StatusServiceUnavailable)
	}
	if status := post(t, false); status != http.StatusForbidden {
		t.Fatalf("invalid-origin mutation during stopping = %d, want %d", status, http.StatusForbidden)
	}

	health, err := http.NewRequest(http.MethodGet, base+"/api/v1/health", nil)
	if err != nil {
		t.Fatal(err)
	}
	health.Header.Set("Origin", base)
	health.Header.Set("Sec-Fetch-Site", "same-origin")
	response, err := client.Do(health)
	if err != nil {
		t.Fatal(err)
	}
	status := response.StatusCode
	response.Body.Close()
	if status == http.StatusServiceUnavailable {
		t.Fatal("a read-only request was refused by the stopping gate")
	}
}

// An engine ended without stopping (a phone's system closing the app, a crash) never reaches unwind. The record of
// the sessions to open again is written while it runs, so the next engine can still offer them.
func TestARunningEngineRecordsItsSessionsBeforeItStops(t *testing.T) {
	dependencies := testDependencies(t)
	dependencies.RestoreRecordInterval = 20 * time.Millisecond
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	served := make(chan error, 1)
	go func() { served <- built.server.Serve() }()
	recording, stopRecording := context.WithCancel(context.Background())
	defer stopRecording()
	built.startRestoreRecording(recording, dependencies)

	process := newStuckProcess()
	if _, err := built.terminals.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "edge",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	}); err != nil {
		t.Fatal(err)
	}

	recorded := func() bool {
		found := false
		_ = filepath.WalkDir(dependencies.Home, func(path string, entry fs.DirEntry, err error) error {
			if err == nil && !entry.IsDir() && filepath.Base(path) == filepath.Base(terminalrestore.PathRelative) {
				contents, readErr := os.ReadFile(path)
				found = readErr == nil && strings.Contains(string(contents), `"alias": "edge"`)
			}
			return nil
		})
		return found
	}
	// sessionRecordLimit は、動いている engine がセッションを書き出すまで待つ上限である。書き出しは
	// RestoreRecordInterval ごとに走り、書けばすぐ返るので、混んだ CI でも足りる長さを取る。
	const sessionRecordLimit = 5 * time.Second
	if !testwait.ReachedWithin(sessionRecordLimit, recorded) {
		t.Fatal("the running engine never recorded its session")
	}

	process.ForceClose()
	if err := built.unwind(dependencies); err != nil {
		t.Fatalf("unwind = %v", err)
	}
	if err := <-served; err != nil {
		t.Fatalf("serve = %v", err)
	}
}
