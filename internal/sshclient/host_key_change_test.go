package sshclient_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/knownhosts"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

func fingerprintOf(key ssh.Signer) string { return ssh.FingerprintSHA256(key.PublicKey()) }

func TestAChangedHostKeyReportsTheOfferedKeyAndEverySavedLineItWasComparedWith(t *testing.T) {
	saved, savedElsewhere, offered := newHostKey(t), newHostKey(t), newHostKey(t)
	firstLine := knownHostsLine("mirage.example.test,203.0.113.10", saved.PublicKey())
	files := map[string]string{
		"/home/ops/.ssh/known_hosts": knownHostsLine("pelican.example.test", newHostKey(t).PublicKey()) + firstLine,
		"/etc/ssh/ssh_known_hosts":   knownHostsLine("mirage.example.test", savedElsewhere.PublicKey()),
	}
	keys := sshclient.HostKeys{
		Read: func(path string) ([]byte, error) { return []byte(files[path]), nil },
		// ~/.ssh がシンボリックリンクなので、削除の操作は実体のパスを名指す。
		DeletablePath: func(path string) (string, bool) {
			return "/srv/dotfiles/ssh/known_hosts", path == "/home/ops/.ssh/known_hosts"
		},
	}
	target := sshclient.Target{Alias: "mirage", HostName: "mirage.example.test", Port: "22", KnownHosts: sshclient.KnownHostsFiles{
		User: []string{"/home/ops/.ssh/known_hosts"}, Global: []string{"/etc/ssh/ssh_known_hosts"},
	}}

	err := verify(keys, target, offered.PublicKey(), nil)
	// ProxyJump の踏み台の失敗に包まれていても、中身は取れる。
	change, changed := sshclient.HostKeyChangeOf(&sshclient.JumpHostError{Name: "mirage", Hop: 1, Hops: 2, Err: err})
	if !changed {
		t.Fatalf("verify = %v, want a host key change", err)
	}
	if change.Alias != "mirage" || change.HostName != "mirage.example.test" || change.Offered.Fingerprint != fingerprintOf(offered) {
		t.Errorf("the change is about %+v, want the key mirage offered", change)
	}
	if len(change.Saved) != 2 {
		t.Fatalf("saved keys = %+v, want the line of each file", change.Saved)
	}
	own, shared := change.Saved[0], change.Saved[1]
	if own.Path != "/srv/dotfiles/ssh/known_hosts" || own.Line != 2 || own.Key.Fingerprint != fingerprintOf(saved) || !own.Deletable {
		t.Errorf("the user's line = %+v", own)
	}
	if fmt.Sprint(own.Hosts) != "[mirage.example.test 203.0.113.10]" {
		t.Errorf("hosts = %v, want every name the line holds", own.Hosts)
	}
	if own.Digest != knownhosts.ContentDigest([]byte(firstLine[:len(firstLine)-1])) {
		t.Errorf("the digest does not name the line that was compared")
	}
	if shared.Path != "/etc/ssh/ssh_known_hosts" || shared.Key.Fingerprint != fingerprintOf(savedElsewhere) || shared.Deletable {
		t.Errorf("the shared line = %+v", shared)
	}
}

// 失効の印と認証局の行は、ホスト鍵として比べた行ではない。削除の対象に入ると、失効させた鍵が
// 未知の鍵に戻る。
func TestAChangedHostKeyLeavesOutRevokedAndCertificateAuthorityLines(t *testing.T) {
	saved, offered := newHostKey(t), newHostKey(t)
	recorder := hostKeysFor("@revoked " + knownHostsLine("203.0.113.10", newHostKey(t).PublicKey()) +
		"@cert-authority " + knownHostsLine("203.0.113.10", newHostKey(t).PublicKey()) +
		knownHostsLine("203.0.113.10", saved.PublicKey()))
	target := sshclient.Target{Alias: "mirage", HostName: "203.0.113.10", Port: "22", KnownHosts: testKnownHosts}

	change, changed := sshclient.HostKeyChangeOf(verify(recorder.HostKeys, target, offered.PublicKey(), recorder))
	if !changed || len(change.Saved) != 1 || change.Saved[0].Key.Fingerprint != fingerprintOf(saved) {
		t.Fatalf("change = %+v, want only the plain line", change)
	}
}

func TestATerminalSessionRefusedForAChangedHostKeyReportsTheChange(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	dialer, _ := unknownHostDialer(contents, knownHostsLine("["+server.Host()+"]:"+server.Port(), newHostKey(t).PublicKey()))

	process, err := dialer.Open(context.Background(), targetWith(server, path), terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = process.Close() }()
	if awaitReady(process) == nil {
		t.Fatal("a host with a changed key was connected to")
	}
	refusing, ok := process.(terminal.HostKeyRefusing)
	if !ok {
		t.Fatal("the SSH process does not report why it refused a host key")
	}
	change, changed := refusing.HostKeyChange()
	if !changed || change.Offered.Fingerprint != fingerprintOf(server.HostKey) {
		t.Fatalf("change = %+v (%t), want the key the server offered", change, changed)
	}
}

// changedHost は、known_hosts にある鍵と違う鍵を提示するサーバーと、断ったあとに古い鍵の削除を尋ねる
// `sshc ssh` の接続である。
type changedHost struct {
	server     *testServer
	target     sshclient.Target
	dialer     sshclient.Dialer
	savedKey   ssh.Signer
	knownHosts string
	// deleted は、削除を認められた行である。
	deleted []terminal.SavedHostKey
	// deleteErr は、削除が返す失敗である。
	deleteErr error
	deletable bool
}

func newChangedHost(t *testing.T) *changedHost {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	host := &changedHost{server: server, target: targetWith(server, path), savedKey: newHostKey(t), deletable: true}
	host.knownHosts = knownHostsLine("["+server.Host()+"]:"+server.Port(), host.savedKey.PublicKey())
	host.dialer, _ = unknownHostDialer(contents, "")
	host.dialer.HostKeys.Read = func(string) ([]byte, error) { return []byte(host.knownHosts), nil }
	host.dialer.HostKeys.DeletablePath = func(path string) (string, bool) { return path, host.deletable }
	host.dialer.HostKeys.DeleteSaved = func(saved []terminal.SavedHostKey) error {
		if host.deleteErr != nil {
			return host.deleteErr
		}
		host.deleted, host.knownHosts = saved, ""
		return nil
	}
	return host
}

func (host *changedHost) open(t *testing.T) terminal.Process {
	process, err := host.dialer.Open(context.Background(), host.target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	return process
}

const deleteQuestion = "connect again (yes/no)? "

func typeAnswer(t *testing.T, process terminal.Process, answer string) {
	t.Helper()
	if _, err := process.Write([]byte(answer + "\r")); err != nil {
		t.Fatal(err)
	}
}

// outcomeOf は、残りの出力を読みながら、接続の結果を待つ。読み手がいないと、答えのエコーの書き込みが
// 止まり、接続が進まない。
func outcomeOf(process terminal.Process) error {
	go func() { _, _ = io.Copy(io.Discard, process) }()
	return awaitReady(process)
}

func TestConfirmingTheChangedHostKeyDeletesTheSavedOneAndAsksAboutTheNewOneBeforeConnecting(t *testing.T) {
	host := newChangedHost(t)
	process := host.open(t)

	question := readUntil(t, process, deleteQuestion)
	for _, key := range []ssh.Signer{host.savedKey, host.server.HostKey} {
		if !strings.Contains(question, fingerprintOf(key)) {
			t.Errorf("the question does not show %s: %q", fingerprintOf(key), question)
		}
	}
	if len(host.deleted) != 0 {
		t.Fatal("the saved key was deleted before the question was answered")
	}
	typeAnswer(t, process, "yes")

	// 削除は新しい鍵の承認ではない。未知のホストとして、もう一度尋ねる。
	readUntil(t, process, "continue connecting (yes/no)? ")
	typeAnswer(t, process, "yes")
	if err := outcomeOf(process); err != nil {
		t.Fatalf("the connection after the deletion = %v", err)
	}
	if len(host.deleted) != 1 || host.deleted[0].Key.Fingerprint != fingerprintOf(host.savedKey) {
		t.Errorf("deleted = %+v, want the saved key", host.deleted)
	}
}

func TestAChangedHostKeyIsRefusedWhenThePersonDoesNotAnswerYes(t *testing.T) {
	for _, answer := range []string{"no", "\x03"} {
		host := newChangedHost(t)
		process := host.open(t)
		readUntil(t, process, deleteQuestion)
		typeAnswer(t, process, answer)

		if err := outcomeOf(process); !errors.Is(err, sshclient.ErrHostKeyChanged) {
			t.Errorf("after %q the connection = %v, want it refused for the changed key", answer, err)
		}
		if len(host.deleted) != 0 {
			t.Errorf("after %q the saved key was deleted", answer)
		}
	}
}

func TestAChangedHostKeyInAFileSSHCDoesNotEditIsRefusedWithoutAsking(t *testing.T) {
	host := newChangedHost(t)
	host.deletable = false

	if err := outcomeOf(host.open(t)); !errors.Is(err, sshclient.ErrHostKeyChanged) {
		t.Fatalf("the connection = %v, want it refused for the changed key", err)
	}
}

func TestAFailedDeletionOfTheSavedHostKeyDoesNotConnectAndSaysWhy(t *testing.T) {
	host := newChangedHost(t)
	host.deleteErr = knownhosts.ErrEntryChanged
	process := host.open(t)
	readUntil(t, process, deleteQuestion)
	typeAnswer(t, process, "yes")

	err := outcomeOf(process)
	if !errors.Is(err, sshclient.ErrHostKeyChanged) || !errors.Is(err, knownhosts.ErrEntryChanged) {
		t.Fatalf("the connection = %v, want the refusal and the reason nothing was deleted", err)
	}
}

func TestACommandRunWithoutAPersonNeverAsksToDeleteASavedHostKey(t *testing.T) {
	host := newChangedHost(t)
	var output strings.Builder

	_, err := host.dialer.Stream(context.Background(), host.target, "true", sshclient.Streams{In: strings.NewReader("yes\n"), Out: &output, Err: &output})
	if !errors.Is(err, sshclient.ErrHostKeyChanged) || len(host.deleted) != 0 {
		t.Fatalf("Stream = %v, deleted %+v, want it refused with nothing deleted", err, host.deleted)
	}
}
