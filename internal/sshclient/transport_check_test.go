package sshclient_test

import (
	"context"
	"io"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

// openShellForCheck は、シェルまで開いたセッションを返す。
func openShellForCheck(t *testing.T, options serverOptions) terminal.Process {
	t.Helper()
	path, contents, public := keyPair(t)
	options.AcceptKeys = []ssh.PublicKey{public}
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	options.OnShell = func(channel ssh.Channel) {
		_, _ = io.WriteString(channel, "ready\r\n")
		<-release
	}
	server := newTestServer(t, options)
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	process, err := dialerFor(t, server, auth).Open(context.Background(), targetWith(server, path), terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	readUntil(t, process, "ready")
	drain(process)
	return process
}

func TestATransportThatDoesNotAnswerIsClosedAndEndsAsLost(t *testing.T) {
	process := openShellForCheck(t, serverOptions{IgnoreKeepAlives: true})

	if process.(terminal.TransportChecking).CheckTransport(50 * time.Millisecond) {
		t.Error("CheckTransport said a transport that ignores keepalives answered")
	}

	done := make(chan terminal.ExitInfo, 1)
	go func() { done <- process.Wait() }()
	select {
	case info := <-done:
		if !info.TransportLost {
			t.Errorf("exit = %+v, want a lost transport", info)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the session kept waiting on a transport that does not answer")
	}
}

func TestATransportThatAnswersIsLeftAlone(t *testing.T) {
	process := openShellForCheck(t, serverOptions{})

	if !process.(terminal.TransportChecking).CheckTransport(5 * time.Second) {
		t.Error("CheckTransport said a working transport did not answer")
	}

	done := make(chan terminal.ExitInfo, 1)
	go func() { done <- process.Wait() }()
	select {
	case info := <-done:
		t.Fatalf("the session ended: %+v", info)
	case <-time.After(100 * time.Millisecond):
	}
}

// 回線を切り替えたあとも転送や長い出力が続いていれば、keepalive の応答が遅れていても、接続は生きている。
func TestATransportThatKeepsReceivingIsLeftAloneWhileItsKeepAliveGoesUnanswered(t *testing.T) {
	_, dialer, target := streamSetup(t, writingWithoutAnsweringKeepAlives(t))
	process, err := dialer.Open(context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	readUntil(t, process, "still here")

	checked := make(chan bool, 1)
	go func() { checked <- process.(terminal.TransportChecking).CheckTransport(200 * time.Millisecond) }()
	// 出力を読み続ける。読むのをやめると、届いたものを数えるところまで来なくなる。
	drain(process)
	if !<-checked {
		t.Error("CheckTransport said a transport that keeps receiving did not answer")
	}
}
