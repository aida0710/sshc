package sshclient_test

import (
	"context"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// shellReceiving は、シェルに届いた最初の length バイトを received へ渡す接続先を用意し、そこへつなぐ関数を返す。
func shellReceiving(t *testing.T, length int) (
	open func(context.Context, terminal.Size) (terminal.Process, error), received <-chan string,
) {
	t.Helper()
	path, contents, public := keyPair(t)
	arrived := make(chan string, 1)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			input := make([]byte, length)
			// OnShell は exec のチャンネルでも呼ばれる。標準入力を送らない exec を、シェルに届いた入力と取り違えない。
			if _, err := io.ReadFull(channel, input); err != nil {
				return
			}
			arrived <- string(input)
		},
	})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	return func(ctx context.Context, size terminal.Size) (terminal.Process, error) {
		// terminal.Registry は開き終えると ctx を取り消すので、接続はそこから切り離す（terminalopen.Opener と同じ）。
		return dialer.Open(context.WithoutCancel(ctx), targetWith(server, path), size)
	}, arrived
}

// expectShellInput は、シェルに want がそのまま届くのを待つ。
func expectShellInput(t *testing.T, received <-chan string, want string) {
	t.Helper()
	select {
	case got := <-received:
		if got != want {
			t.Fatalf("the shell received %d bytes that differ from the %d bytes sent", len(got), len(want))
		}
	case <-time.After(testwait.Limit):
		t.Fatalf("the shell never received all %d bytes", len(want))
	}
}

// linesLongerThan は、どこが欠けても分かるように番号を付けた、length バイトを超えるコマンドの行を作る。
func linesLongerThan(length int) string {
	var lines strings.Builder
	for number := 1; lines.Len() <= length; number++ {
		fmt.Fprintf(&lines, "echo %d\n", number)
	}
	return lines.String()
}

func TestAPasteLongerThanTheKeystrokeBufferReachesTheShellWhole(t *testing.T) {
	paste := "\x1b[200~" + linesLongerThan(3*sshclient.MaxBufferedInput) + "\x1b[201~"
	open, received := shellReceiving(t, len(paste))
	process, err := open(context.Background(), terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = process.Close() }()
	drain(process)
	if err := awaitReady(process); err != nil {
		t.Fatal(err)
	}

	if _, err := process.Write([]byte(paste)); err != nil {
		t.Fatal(err)
	}
	expectShellInput(t, received, paste)
}

func TestAStartupCommandLongerThanTheKeystrokeBufferIsTypedWholeWithItsEnter(t *testing.T) {
	command := linesLongerThan(3 * sshclient.MaxBufferedInput)
	open, received := shellReceiving(t, len(command)+len("\r"))
	registry := &terminal.Registry{}
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican", Open: open,
		Startup: func() terminal.Startup {
			return terminal.Startup{Steps: []terminal.StartupStep{{Send: command, Enter: true}}}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = registry.Close(session.ID()) }()

	expectShellInput(t, received, command+"\r")
}
