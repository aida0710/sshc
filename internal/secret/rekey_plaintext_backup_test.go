package secret_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/envelope"
	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/secret"
	"sshc/internal/storage"
)

const contentsBeforeTheCommandLine = "r100 ssh-ed25519 AAAA\n"

// commitFromTheCommandLine は、sshc ssh がホスト鍵や検出した OS を保存するときと同じく、鍵を持たない
// マネージャで ~/.ssh の下の name を書き換え、平文で残る控えの場所を返す。
func commitFromTheCommandLine(t *testing.T, workspace *storage.Workspace, name string) string {
	t.Helper()
	path := filepath.Join(workspace.Root(), filepath.FromSlash(name))
	if err := workspace.EnsureDirectory(filepath.Dir(path)); err != nil {
		t.Fatal(err)
	}
	commandLine := storage.NewManager(workspace, time.Now, rand.Reader)
	var replaced storage.Result
	for _, change := range []storage.Change{
		{Path: path, Contents: []byte(contentsBeforeTheCommandLine)},
		{
			Path: path, Contents: []byte("written by the command line\n"),
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest([]byte(contentsBeforeTheCommandLine))},
		},
	} {
		result, err := commandLine.Commit(storage.Request{Operation: "test.command-line", Changes: []storage.Change{change}})
		if err != nil {
			t.Fatal(err)
		}
		replaced = result
	}
	return filepath.Join(replaced.BackupDir, filepath.FromSlash(name))
}

func assertBackupReads(t *testing.T, manager *storage.Manager, backup string) {
	t.Helper()
	contents, err := manager.ReadBackup(backup)
	if err != nil || string(contents) != contentsBeforeTheCommandLine {
		t.Errorf("ReadBackup = %q, %v; want the contents before the command line wrote the file", contents, err)
	}
}

func TestChangeMasterPasswordSealsTheBackupsTheCommandLineLeftInPlaintext(t *testing.T) {
	for _, name := range []string{"known_hosts", "sshc/metadata.json"} {
		t.Run(name, func(t *testing.T) {
			service, workspace, manager := recoveryService(t)
			if err := service.Initialise(passphrase); err != nil {
				t.Fatal(err)
			}
			backup := commitFromTheCommandLine(t, workspace, name)
			assertBackupReads(t, manager, backup)

			const next = "a different master password"
			if err := service.ChangeMasterPassword(context.Background(), passphrase, next); err != nil {
				t.Fatalf("ChangeMasterPassword with a plaintext backup = %v", err)
			}

			sealed, err := os.ReadFile(backup)
			if err != nil {
				t.Fatal(err)
			}
			if !envelope.HasMagic(sealed) {
				t.Errorf("the backup is still plaintext after the change: %q", sealed)
			}
			assertBackupReads(t, manager, backup)
			// 暗号化し直した控えは、次の変更ではほかの控えと同じに扱える。
			if err := service.ChangeMasterPassword(context.Background(), next, "yet another master password"); err != nil {
				t.Fatalf("the next ChangeMasterPassword = %v", err)
			}
			assertBackupReads(t, manager, backup)
		})
	}
}

// 暗号文として壊れた控えを平文とみなすと、開けない中身を新しい鍵で包み直してしまう。
func TestChangeMasterPasswordRefusesADamagedBackupOfAFileTheCommandLineWrites(t *testing.T) {
	service, workspace, manager := recoveryService(t)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	backup := commitFromTheCommandLine(t, workspace, "known_hosts")
	sealed, err := service.SealBackup([]byte(contentsBeforeTheCommandLine))
	if err != nil {
		t.Fatal(err)
	}
	damaged := sealed[:len(sealed)-1]
	acltest.WritePrivateFile(t, backup, damaged)

	if _, err := manager.ReadBackup(backup); err == nil {
		t.Error("ReadBackup returned a damaged backup as plaintext")
	}
	if err := service.ChangeMasterPassword(context.Background(), passphrase, "a different master password"); err == nil {
		t.Error("ChangeMasterPassword accepted a damaged backup")
	}
	if left, err := os.ReadFile(backup); err != nil || !bytes.Equal(left, damaged) {
		t.Errorf("the refused change rewrote the damaged backup: %v", err)
	}
}

// Vault は、鍵を持つ sshcエンジンだけが書く。平文の Vault の控えは読まない。
func TestReadBackupRefusesAPlaintextVaultBackup(t *testing.T) {
	service, workspace, manager := recoveryService(t)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	change := filepath.Dir(commitFromTheCommandLine(t, workspace, "known_hosts"))
	backup := filepath.Join(change, filepath.FromSlash(secret.WorkspacePath))
	acltest.WritePrivateFile(t, backup, []byte("{}"))

	if contents, err := manager.ReadBackup(backup); err == nil {
		t.Errorf("ReadBackup(vault) = %q; want a refusal", contents)
	}
}
