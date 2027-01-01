package sshclient_test

import (
	"context"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/knownhosts"
	"sshc/internal/sshclient"
	"sshc/internal/testwait"
)

func TestRunSendsStdinAndReadsTheOutput(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			// 届いたものをそのまま返す。argv ではなく stdin を通ったことを、
			// これで見る。
			received, _ := io.ReadAll(channel)
			_, _ = channel.Write([]byte("received:" + string(received)))
		},
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}

	output, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server, path),
		sshclient.Command{Line: "install-key", Stdin: []byte("ssh-ed25519 AAAA fixture\n")})
	if err != nil {
		t.Fatalf("Run = %v", err)
	}
	if !strings.Contains(string(output.Stdout), "ssh-ed25519 AAAA fixture") {
		t.Fatalf("stdout = %q", output.Stdout)
	}
	// 公開鍵が argv に乗ることは決してない。
	if strings.Contains(server.Command(), "ssh-ed25519") {
		t.Fatalf("the key reached the command line: %q", server.Command())
	}
	if server.Command() != "install-key" {
		t.Errorf("command = %q", server.Command())
	}
	if server.ShellRan() {
		t.Error("Run started a shell instead of a command")
	}
}

// 渡した内容を読み切らずに終わるコマンドも、成功は成功として返す。
func TestRunReturnsTheExitStatusOfACommandThatStopsReadingItsInput(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) { _, _ = io.WriteString(channel, "first\n") },
	})

	output, err := dialer.Run(context.Background(), target, sshclient.Command{Line: "head -n 1", Stdin: inputBeyondTheWindow()})

	if err != nil || output.ExitCode != 0 || string(output.Stdout) != "first\n" {
		t.Errorf("Run = %+v, %v, want the remote exit status 0 and its output", output, err)
	}
}

// 非対話処理なのでターミナルを要求しない。
func TestRunRequestsNoTerminal(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}

	if _, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server, path), sshclient.Command{Line: "true"},
	); err != nil {
		t.Fatalf("Run = %v", err)
	}
	if term, _ := server.PTY(); term != "" {
		t.Fatalf("Run asked for a terminal: %q", term)
	}
}

// 終了コードは結果であって失敗ではない。リモートが応答したのだから、その結果を返す。
func TestRunReportsANonZeroExitAsAResult(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}, ExitCode: 3})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}

	output, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server, path), sshclient.Command{Line: "false"})
	if err != nil {
		t.Fatalf("Run = %v", err)
	}
	if output.ExitCode != 3 {
		t.Fatalf("exit = %d", output.ExitCode)
	}
}

// 相手が延々と喋っても、取り込む量には上限がある。
func TestRunCapsWhatItTakesIn(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			noise := strings.Repeat("noisy line\n", 64<<10)
			_, _ = io.WriteString(channel, noise)
		},
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}

	output, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server, path), sshclient.Command{Line: "talk"})
	if err != nil {
		t.Fatalf("Run = %v", err)
	}
	if len(output.Stdout) > sshclient.MaxCapturedOutput {
		t.Fatalf("stdout = %d bytes, past the ceiling", len(output.Stdout))
	}
	if !output.Truncated {
		t.Fatal("the output was cut but not reported as truncated")
	}
}

// 非対話処理なのでユーザー入力を待たない。
func TestRunNeverAsksTheUser(t *testing.T) {
	server := newTestServer(t, serverOptions{Password: "hunter2"})
	// パスワード認証しか受け付けないサーバーに、尋ねる手段の無い接続で挑む。
	if _, err := dialerFor(t, server, sshclient.Auth{}).Run(
		context.Background(), targetWith(server), sshclient.Command{Line: "true"},
	); err == nil {
		t.Fatal("Run authenticated without anything to offer")
	}
	if attempts := server.Attempts(); attempts != 0 {
		t.Fatalf("Run offered a credential %d time(s)", attempts)
	}
}

func TestRunUsesAStoredPasswordWithoutAskingTheUser(t *testing.T) {
	server := newTestServer(t, serverOptions{Password: "hunter2"})
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) {
		return "hunter2", true
	}}

	output, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server), sshclient.Command{Line: "true"},
	)

	if err != nil {
		t.Fatalf("Run = %v", err)
	}
	if output.ExitCode != 0 {
		t.Fatalf("exit = %d, want 0", output.ExitCode)
	}
}

func TestRunLetsACommandOutliveTheConnectTimeout(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		// sleep-allowed: 偽のサーバーで、ConnectTimeout より長く走るコマンドを真似る。
		OnShell: func(ssh.Channel) { time.Sleep(600 * time.Millisecond) },
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	target := targetWith(server, path)
	target.Timeout = 200 * time.Millisecond

	output, err := dialerFor(t, server, auth).Run(context.Background(), target, sshclient.Command{Line: "backup"})
	if err != nil {
		t.Fatalf("Run = %v; the connect timeout cut a command that was already running", err)
	}
	if output.ExitCode != 0 {
		t.Fatalf("exit code = %d, want 0", output.ExitCode)
	}
}

func TestRunSendsTheConfiguredKeepAliveWhileACommandRuns(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		// sleep-allowed: 偽のサーバーで、キープアライブを何度か送るあいだ走り続けるコマンドを真似る。
		OnShell: func(ssh.Channel) { time.Sleep(300 * time.Millisecond) },
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	target := targetWith(server, path)
	target.KeepAlive = 50 * time.Millisecond

	if _, err := dialerFor(t, server, auth).Run(context.Background(), target, sshclient.Command{Line: "backup"}); err != nil {
		t.Fatal(err)
	}
	if server.KeepAlives() == 0 {
		t.Fatal("no keepalive reached the server during a long command")
	}
}

func TestRunStopsACommandAtItsLimit(t *testing.T) {
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell:    func(ssh.Channel) { <-release },
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}

	_, err := dialerFor(t, server, auth).Run(context.Background(), targetWith(server, path),
		sshclient.Command{Line: "sleep forever", Limit: 200 * time.Millisecond})
	if !errors.Is(err, sshclient.ErrCommandTimedOut) {
		t.Fatalf("Run = %v, want ErrCommandTimedOut", err)
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Run = %v; callers cannot recognise it as a deadline", err)
	}
}

func TestRunStopsWhenTheContextIsDone(t *testing.T) {
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell:    func(ssh.Channel) { <-release },
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	ctx, cancel := context.WithCancel(context.Background())
	finished := make(chan error, 1)
	go func() {
		_, err := dialerFor(t, server, auth).Run(ctx, targetWith(server, path), sshclient.Command{Line: "sleep forever"})
		finished <- err
	}()
	// remoteCommandStartLimit は、偽のサーバーでコマンドが始まるまで待つ上限である。始まればすぐ返る。
	const remoteCommandStartLimit = 5 * time.Second
	testwait.ReachedWithin(remoteCommandStartLimit, func() bool { return server.Command() != "" })
	if server.Command() == "" {
		t.Fatal("the remote command never started")
	}
	cancel()
	select {
	case err := <-finished:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Run = %v, want context.Canceled", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Run did not stop after context cancellation")
	}
}

func TestRunUsesFailureExitWhenTheRemoteOmitsAStatus(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public}, OmitExitStatus: true,
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}

	output, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server, path), sshclient.Command{Line: "broken"},
	)
	if err == nil {
		t.Fatal("Run accepted a command result without an exit status")
	}
	if output.ExitCode != sshclient.RemoteFailureExit {
		t.Fatalf("exit = %d, want %d", output.ExitCode, sshclient.RemoteFailureExit)
	}
}

func TestRunRefusesAnUnknownProxyJumpWithoutPersistingIt(t *testing.T) {
	path, contents, public := keyPair(t)
	inner := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	edge := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public}, AllowDirectTCPIP: true,
	})
	edge.allow(inner.Address())
	written := 0
	dialer := sshclient.Dialer{
		Auth: sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }},
		HostKeys: sshclient.HostKeys{
			Read: func(string) ([]byte, error) {
				return []byte(knownHostsLine("["+inner.Host()+"]:"+inner.Port(), inner.HostKey.PublicKey())), nil
			},
			Add: func(string, knownhosts.Candidate) error { written++; return nil },
		},
	}
	target := targetWith(inner, path)
	jump := targetWith(edge, path)
	jump.Strict = "no"
	target.Jump = []sshclient.Target{jump}

	output, err := dialer.Run(context.Background(), target, sshclient.Command{Line: "true"})
	if !errors.Is(err, sshclient.ErrHostKeyUnknown) {
		t.Fatalf("Run = %v, want ErrHostKeyUnknown", err)
	}
	if output.ExitCode != sshclient.RemoteFailureExit {
		t.Fatalf("exit = %d, want %d", output.ExitCode, sshclient.RemoteFailureExit)
	}
	if written != 0 {
		t.Fatal("Run persisted an unknown ProxyJump host key")
	}
}

// Observe は、コマンドが終わるのを待たずに、標準出力と標準エラーを受け取る。
func TestRunShowsTheOutputToTheObserverWhileTheCommandRuns(t *testing.T) {
	path, contents, public := keyPair(t)
	firstSeen := make(chan struct{})
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			_, _ = io.WriteString(channel, "downloading\n")
			// 最初の行が見えるまで終わらない。終わってから渡すのでは、ここで止まる。
			select {
			case <-firstSeen:
			case <-time.After(10 * time.Second):
				return
			}
			_, _ = io.WriteString(channel.Stderr(), "warning\n")
		},
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	observer := &signallingWriter{wanted: "downloading\n", seen: firstSeen}

	output, err := dialerFor(t, server, auth).Run(
		context.Background(), targetWith(server, path),
		sshclient.Command{Line: "update", Observe: observer})
	if err != nil {
		t.Fatalf("Run = %v", err)
	}
	if got := observer.text(); got != "downloading\nwarning\n" {
		t.Fatalf("observed = %q", got)
	}
	if string(output.Stdout) != "downloading\n" || string(output.Stderr) != "warning\n" {
		t.Fatalf("captured = %q / %q", output.Stdout, output.Stderr)
	}
}

// signallingWriter は、受け取った内容を貯め、wanted を受け取ったら seen を閉じる。
type signallingWriter struct {
	mutex    sync.Mutex
	received strings.Builder
	wanted   string
	seen     chan struct{}
	once     sync.Once
}

func (w *signallingWriter) Write(p []byte) (int, error) {
	w.mutex.Lock()
	defer w.mutex.Unlock()
	w.received.Write(p)
	if strings.Contains(w.received.String(), w.wanted) {
		w.once.Do(func() { close(w.seen) })
	}
	return len(p), nil
}

func (w *signallingWriter) text() string {
	w.mutex.Lock()
	defer w.mutex.Unlock()
	return w.received.String()
}
