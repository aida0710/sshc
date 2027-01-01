package app

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/secret"
)

// linkedSSHConfig は、~/.ssh の表記で鍵を指す接続先 edge の設定である。
const linkedSSHConfig = "Host edge\n\tHostName edge.internal\n\tIdentityFile ~/.ssh/keys/id_edge\n"

// homeWithLinkedSSH は、~/.ssh が dotfiles のフォルダへのシンボリックリンクで、linkedSSHConfig を持つホームを作る。
func homeWithLinkedSSH(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	linkedSSH := filepath.Join(home, "dotfiles", "ssh")
	if err := os.MkdirAll(linkedSSH, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(linkedSSH, filepath.Join(home, ".ssh")); err != nil {
		t.Skipf("this platform cannot create the symlink: %v", err)
	}
	if err := os.WriteFile(filepath.Join(linkedSSH, "config"), []byte(linkedSSHConfig), 0o600); err != nil {
		t.Fatal(err)
	}
	return home
}

func TestTheStoredPassphraseUnlocksAKeyWhenTheSSHDirectoryIsASymlink(t *testing.T) {
	services, err := newEngineServices(Dependencies{Home: homeWithLinkedSSH(t), Random: rand.Reader})
	if err != nil {
		t.Fatal(err)
	}
	if err := services.vault.Initialise(""); err != nil {
		t.Fatal(err)
	}
	defer services.vault.Lock()
	if err := services.vault.SetCredential(secret.KindKeyPassphrase, "edge key", "a stored passphrase"); err != nil {
		t.Fatal(err)
	}
	if err := services.vault.AssignCredential(secret.KindKeyPassphrase, "keys/id_edge", "edge key"); err != nil {
		t.Fatal(err)
	}
	target, err := services.ssh.target("edge")
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Identities) != 1 {
		t.Fatalf("identities = %q, want one", target.Identities)
	}

	if got, found := services.ssh.dialer.Auth.Stored(target.Identities[0]); !found || got != "a stored passphrase" {
		t.Errorf("Stored(%q) = %q, %v; want the stored passphrase", target.Identities[0], got, found)
	}
	outside := filepath.Join(filepath.Dir(services.workspace.Home()), "keys", "id_edge")
	if got, found := services.ssh.dialer.Auth.Stored(outside); found {
		t.Errorf("Stored(%q) = %q; a key outside ~/.ssh has no stored passphrase", outside, got)
	}
}

func TestTheCommandLineAsksForTheStoredPassphraseByTheKeysPathWhenTheSSHDirectoryIsASymlink(t *testing.T) {
	var asked string
	connection, err := NewCLIConnection(CLIConnectionOptions{
		Home: homeWithLinkedSSH(t),
		Passphrase: func(relativePath string) (string, bool) {
			asked = relativePath
			return "a stored passphrase", true
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	target, err := connection.Resolve("edge")
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Identities) != 1 {
		t.Fatalf("identities = %q, want one", target.Identities)
	}

	if got, found := connection.parts.dialer.Auth.Stored(target.Identities[0]); !found || got != "a stored passphrase" {
		t.Errorf("Stored(%q) = %q, %v; want the stored passphrase", target.Identities[0], got, found)
	}
	if asked != "keys/id_edge" {
		t.Errorf("asked for %q, want keys/id_edge", asked)
	}
}
