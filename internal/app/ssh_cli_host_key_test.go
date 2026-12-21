package app

import (
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/knownhosts"
	"sshc/internal/terminal"
)

const (
	pelicanHostKeyLine = "pelican.example.test ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGZpeHR1cmVrZXlmaXh0dXJla2V5Zml4dHVyZWtl"
	mirageHostKeyLine  = "mirage.example.test ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGZpeHR1cmVrZXlmaXh0dXJla2V5Zml4dHVyZWtl"
)

func homeWithKnownHosts(t *testing.T) (home, path string) {
	t.Helper()
	home = t.TempDir()
	path = filepath.Join(home, ".ssh", "known_hosts")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(pelicanHostKeyLine+"\n"+mirageHostKeyLine+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return home, path
}

func TestCLIConnectionDeletesOnlyTheConfirmedLineFromKnownHosts(t *testing.T) {
	home, path := homeWithKnownHosts(t)
	connection, err := NewCLIConnection(CLIConnectionOptions{Home: home, OffersToDeleteSavedHostKeys: true})
	if err != nil {
		t.Fatal(err)
	}
	keys := connection.parts.dialer.HostKeys
	if _, deletable := keys.DeletablePath(path); !deletable {
		t.Fatalf("%s is not reported as deletable", path)
	}

	if err := keys.DeleteSaved([]terminal.SavedHostKey{{Line: 2, Digest: knownhosts.ContentDigest([]byte(mirageHostKeyLine))}}); err != nil {
		t.Fatal(err)
	}
	remaining, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(remaining) != pelicanHostKeyLine+"\n" {
		t.Errorf("known_hosts = %q, want only the other host's line", remaining)
	}
}

// 標準入力がパイプのとき、流し込んだ内容を、削除を認めた答えとして読まない。
func TestCLIConnectionWithoutATerminalDoesNotOfferToDeleteSavedHostKeys(t *testing.T) {
	home, _ := homeWithKnownHosts(t)
	connection, err := NewCLIConnection(CLIConnectionOptions{Home: home})
	if err != nil {
		t.Fatal(err)
	}
	if connection.parts.dialer.HostKeys.DeleteSaved != nil {
		t.Error("a connection without a terminal can delete saved host keys")
	}
}
