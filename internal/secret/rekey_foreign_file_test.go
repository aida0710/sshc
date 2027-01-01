package secret_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/storage"
)

// Finder やエクスプローラーが backups に作ったファイルは、バックアップではない。暗号化し直そうとすると、以後の変更が
// 毎回失敗する。~/.ssh にある同じ名前のファイルを sshc が控えたものは、バックアップなので新しい鍵へ移す。
func TestChangeMasterPasswordSkipsFilesOtherProgramsLeftAmongTheBackups(t *testing.T) {
	home := t.TempDir()
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	if err := workspace.EnsureDirectory(workspace.Root()); err != nil {
		t.Fatal(err)
	}
	service, manager := newSealedService(workspace, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	const original = "view settings of ~/.ssh"
	metadata := filepath.Join(workspace.Root(), ".DS_Store")
	if err := os.WriteFile(metadata, []byte(original), 0o600); err != nil {
		t.Fatal(err)
	}
	change, err := manager.Commit(storage.Request{Operation: "test.replace", Changes: []storage.Change{{
		Path: metadata, Contents: []byte("replaced"),
		Precondition: storage.Precondition{Exists: true, Digest: storage.Digest([]byte(original))},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	backups := filepath.Join(workspace.StateDir(), storage.BackupDirectoryName)
	backedUp := filepath.Join(backups, change.ID, ".DS_Store")
	leftovers := []string{
		filepath.Join(backups, ".DS_Store"),
		filepath.Join(backups, "notes", "memo.txt"),
		filepath.Join(backups, change.ID, "Desktop.ini"),
	}
	for _, leftover := range leftovers {
		acltest.WritePrivateFile(t, leftover, []byte("left by another program"))
	}

	if err := service.ChangeMasterPassword(context.Background(), passphrase, "a new master password"); err != nil {
		t.Fatalf("ChangeMasterPassword with files of other programs among the backups = %v", err)
	}

	for _, leftover := range leftovers {
		if body, err := os.ReadFile(leftover); err != nil || string(body) != "left by another program" {
			t.Errorf("%s = %q, %v; want it untouched", leftover, body, err)
		}
	}
	if body, err := manager.ReadBackup(backedUp); err != nil || string(body) != original {
		t.Errorf("the backup of ~/.ssh/.DS_Store = %q, %v; want it readable with the new master password", body, err)
	}
}
