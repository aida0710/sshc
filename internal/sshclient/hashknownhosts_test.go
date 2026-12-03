package sshclient_test

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sshc/internal/effective"
	"sshc/internal/knownhosts"
	"sshc/internal/sshclient"
	"sshc/internal/storage"
)

// HashKnownHosts yes の接続先で受け入れた鍵は、OpenSSH と同じく接続先の名前を |1|salt|hash の形にして
// known_hosts へ書く。known_hosts を読めた人に、接続先の一覧を渡さないためである。次の接続は、その行で
// 同じホストと分かる。
func TestAKeyAcceptedWithHashKnownHostsIsSavedWithoutTheHostName(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	service := knownhosts.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), knownhosts.Scanner{})
	keys := sshclient.HostKeys{Read: service.ReadFile, Add: service.Remember}
	file := filepath.Join(workspace.Root(), "known_hosts")
	facts := effective.LocalFacts{User: "tester", Home: home, Hostname: "laptop.local", UID: "501"}
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
		"dunlin": {
			"hostname": {"dunlin.example.test"}, "port": {"2222"},
			"stricthostkeychecking": {"accept-new"}, "hashknownhosts": {"yes"},
			"userknownhostsfile": {file},
		},
	}), facts)
	if err != nil {
		t.Fatal(err)
	}
	host := newHostKey(t)

	if err := verify(keys, target, host.PublicKey(), nil); err != nil {
		t.Fatalf("verify = %v", err)
	}
	written, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(written), "dunlin") || !strings.HasPrefix(string(written), "|1|") {
		t.Fatalf("known_hosts = %q, want the host name hashed", written)
	}

	if err := verify(keys, target, newHostKey(t).PublicKey(), nil); err == nil {
		t.Fatal("another key for the hashed host was accepted; the saved line did not name the host")
	}
}
