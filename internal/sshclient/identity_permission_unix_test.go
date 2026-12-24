//go:build unix

package sshclient_test

import (
	"context"
	"io"
	"os"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
)

const openPermissionWarning = "に、ほかのユーザーの権限が付いています"

// runLog は、尋ねない接続でコマンドを1つ実行し、ターミナルか標準エラー出力に出た行を返す。
func runLog(t *testing.T, dialer sshclient.Dialer, target sshclient.Target) string {
	t.Helper()
	var log strings.Builder
	streams := sshclient.Streams{Out: io.Discard, Err: &log}
	if _, err := dialer.Stream(context.Background(), target, "true", streams); err != nil {
		t.Fatalf("Stream = %v (%s)", err, log.String())
	}
	return log.String()
}

func TestAPrivateKeyOtherUsersCanReadIsUsedWithAWarning(t *testing.T) {
	home := t.TempDir()
	path, key := writeKey(t, home, "id_open", nil)
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{key.PublicKey()}})

	log := runLog(t, dialerFor(t, server, sshclient.Auth{Home: home}), targetWith(server, path))

	want := "[sshc] 秘密鍵 ~/id_open に、ほかのユーザーの権限が付いています（0644）。chmod 600で、自分だけの権限に変更してください。\r\n"
	if strings.Count(log, want) != 1 {
		t.Errorf("log = %q, want one line %q", log, want)
	}
}

// 踏み台と接続先で同じ鍵を使う接続は多い。同じ行を繰り返さない。
func TestAKeyUsedOnTwoHopsIsWarnedAboutOnce(t *testing.T) {
	path, key := writeKey(t, t.TempDir(), "id_open", nil)
	if err := os.Chmod(path, 0o640); err != nil {
		t.Fatal(err)
	}
	accepted := []ssh.PublicKey{key.PublicKey()}
	inner := newTestServer(t, serverOptions{AcceptKeys: accepted})
	edge := newTestServer(t, serverOptions{AcceptKeys: accepted, AllowDirectTCPIP: true})
	edge.allow(inner.Address())
	target := targetWith(inner, path)
	target.Jump = []sshclient.Target{targetWith(edge, path)}

	known := knownHostsLine("["+inner.Host()+"]:"+inner.Port(), inner.HostKey.PublicKey()) +
		knownHostsLine("["+edge.Host()+"]:"+edge.Port(), edge.HostKey.PublicKey())
	dialer := dialerFor(t, inner, sshclient.Auth{})
	dialer.HostKeys.Read = func(string) ([]byte, error) { return []byte(known), nil }

	log := runLog(t, dialer, target)

	if got := strings.Count(log, openPermissionWarning); got != 1 {
		t.Errorf("warned %d times, want once: %q", got, log)
	}
}

func TestAKeyFileThatIsNotUsedToSignIsNotWarnedAbout(t *testing.T) {
	directory := t.TempDir()
	open, openKey := writeKey(t, directory, "id_open", nil)
	closed, closedKey := writeKey(t, directory, "id_closed", nil)
	if err := os.Chmod(open, 0o644); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name   string
		paths  []string
		accept ssh.Signer
		agent  sshclient.AgentConnector
	}{
		{"a private key only its owner can read", []string{closed}, closedKey, nil},
		{"a key the server refused", []string{open, closed}, closedKey, nil},
		{"a key the agent signs with", []string{open}, openKey, agentHolding(t, "", open)},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{test.accept.PublicKey()}})

			log := runLog(t, dialerFor(t, server, sshclient.Auth{Agent: test.agent}), targetWith(server, test.paths...))

			if strings.Contains(log, openPermissionWarning) {
				t.Errorf("log = %q, want no warning", log)
			}
		})
	}
}
