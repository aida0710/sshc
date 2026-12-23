package sshclient_test

import (
	"context"
	"errors"
	"net"
	"testing"

	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

func targetWithRemoteCommand(t *testing.T, command string) sshclient.Target {
	t.Helper()
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
		"dunlin": {"hostname": {"192.0.2.9"}, "user": {"ops"}, "port": {"2222"}, "remotecommand": {command}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	return target
}

func TestTheTokensOfRemoteCommandAreReplaced(t *testing.T) {
	for written, want := range map[string]string{
		"tmux new -A -s %n":        "tmux new -A -s dunlin",
		"echo %r@%h:%p from %u@%L": "echo ops@192.0.2.9:2222 from tester@laptop",
		"date +%%Y-%%m-%%d":        "date +%Y-%m-%d",
		"echo ${HOME}":             "echo ${HOME}",
		"none":                     "",
	} {
		if got := targetWithRemoteCommand(t, written).RemoteCommand; got != want {
			t.Errorf("RemoteCommand %s = %q, want %q", written, got, want)
		}
	}
}

// OpenSSH は、知らないトークンのある RemoteCommand では接続しない。書かれたまま実行すると、`%Y` のような
// 文字列がコマンドの引数として残る。
func TestARemoteCommandWithAnUnknownTokenIsRefusedBeforeConnecting(t *testing.T) {
	target := targetWithRemoteCommand(t, "date +%Y")
	dialer := sshclient.Dialer{Dial: func(context.Context, string, string) (net.Conn, error) {
		t.Error("sshc dialled the host")
		return nil, errors.New("not reachable")
	}}
	process, err := dialer.Open(context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = process.Close() }()
	readUntil(t, process, "RemoteCommandに使用できないトークンがあります")
}
